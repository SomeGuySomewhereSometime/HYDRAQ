import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Antigravity, antigravityProcessSettings } from '../lib/antigravity.mjs';
import { Providers } from '../lib/providers.mjs';
import { createHttpServer } from '../lib/http.mjs';
import { antigravityDiagnostics, antigravityRefusalKind } from '../lib/antigravity-diagnostics.mjs';
import { acpInteractivePolicy, decide } from '../lib/antigravity-guard.mjs';
import { OpinionClient } from './fixtures/opinion-client.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const waitFor = async (predicate, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Tempo excedido.');
    await new Promise(r => setTimeout(r, 10));
  }
};

async function setup(t, { acp = true, env = {}, sandboxCheck, silenceWarningMs = 120_000, stallTimeoutMs = 600_000, guarded = true } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hydraq-agy-acp-'));
  const hooksFile = path.join(dir, 'hooks.json');
  const guardDirectory = path.join(dir, 'guard');
  const argsLog = path.join(dir, 'args.log');
  const options = {
    dataDir: path.join(dir, 'state'),
    defaultCwd: dir,
    settingsFile: path.join(dir, 'settings.json'),
    executable: process.execPath,
    prefixArgs: [path.join(root, 'test/fixtures/fake-agy-acp.mjs')],
    env: { ...process.env, FAKE_AGY_ARGS_LOG: argsLog, ...(guarded ? { FAKE_AGY_HOOKS: hooksFile } : {}), ...env },
    ...(guarded ? { hooksFile, guardDirectory } : {}),
    acp,
    sandboxCheck: sandboxCheck === undefined ? null : sandboxCheck,
    silenceWarningMs,
    stallTimeoutMs,
  };
  const client = new Antigravity(options);
  await client.load();
  await client.connect();
  const cleanup = [client];
  t.after(async () => {
    for (const c of cleanup) await c.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  return { client, dir, options, hooksFile, guardDirectory, argsLog, cleanup };
}

test('continuidade headless -> ACP -> Multi (stream-json) -> ACP mantém o mesmo ID nativo', async t => {
  const { client, dir } = await setup(t);
  const c = await client.create({ cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  // 1. Create session via stream-json (e.g. Multi/internal)
  await client.send(c.id, 'primeiro em headless', 'r1', { permissionRoute: 'multi' });
  await waitFor(() => c.status === 'completed');
  const nativeId = c.threadId;
  assert.ok(nativeId.startsWith('hl-'));
  assert.equal(c.turns[0].transport, 'stream-json');
  assert.match(c.messages.at(-1).text, /STREAM #1/);

  // 2. Resume exact same ID in Normal chat over ACP (and switch model to Claude)
  await client.send(c.id, 'segundo em ACP', 'r2', { model: 'claude-sonnet-5-5', effort: 'high' });
  await waitFor(() => c.status === 'completed');
  assert.equal(c.threadId, nativeId);
  assert.equal(c.turns[1].transport, 'acp');
  assert.match(c.messages.at(-1).text, /ACP #2 claude-sonnet-5-5\/high default \(prev:1\)/);
  assert.equal(c.turns[1].nativeTurnUsage.input_tokens, 100);

  // 3. Orchestrator model without thought_level works in ACP too
  await client.send(c.id, 'terceiro orchestrator', 'r3', { model: 'gemini-pro-orchestrator-neon', effort: 'medium' });
  await waitFor(() => c.status === 'completed');
  assert.equal(c.threadId, nativeId);
  assert.match(c.messages.at(-1).text, /ACP #3 gemini-pro-orchestrator-neon/);

  // 4. Multi round goes back to stream-json on the exact same native ID
  await client.send(c.id, 'quarto multi', 'r4', { model: 'gemini-4-hydrogen', effort: 'low', dual: true });
  await waitFor(() => c.status === 'completed');
  assert.equal(c.threadId, nativeId);
  assert.equal(c.turns[3].transport, 'stream-json');
  assert.match(c.messages.at(-1).text, /STREAM #4.*prev:3/);
});

test('aprovações ACP via HTTP /api/respond: permitir vale só para uma ação, recusar bloqueia e opções persistentes são filtradas', async t => {
  const { client, dir } = await setup(t);
  const codex = new OpinionClient('codex', path.join(dir, 'codex'));
  const hub = new Providers({ dataDir: path.join(dir, 'hub'), defaultCwd: dir, clients: { codex, antigravity: client } });
  const server = createHttpServer({ hydraq: hub, publicDir: path.join(root, 'public') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeStreams(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(base + '/api/bootstrap', { headers: { 'X-HYDRAQ-Bootstrap': '1' } })).json();
  const post = async (route, body) => {
    const res = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hydraq-token': token }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  const created = await post('/api/conversations', { provider: 'antigravity', cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  assert.equal(created.status, 201);
  assert.equal(created.body.capabilities.nativeApprovals, true);
  const c = client.conversation(created.body.id);

  const sent = await post(`/api/conversations/${c.id}/send`, { text: 'acp-two-approvals', requestId: 'appr-1' });
  assert.equal(sent.status, 200);

  // First approval: allow_once (only one-shot options exposed, allow_always filtered out!)
  await waitFor(() => hub.snapshot().approvals.length === 1);
  const req1 = hub.snapshot().approvals[0];
  assert.ok(req1.id.startsWith('antigravity:'));
  assert.equal(req1.method, 'session/request_permission');
  assert.deepEqual(req1.params.options.map(o => o.kind), ['allow_once', 'reject_once']);
  assert.equal(c.status, 'waiting');
  const res1 = await post('/api/respond', { id: req1.id, optionId: 'allow' });
  assert.equal(res1.status, 200);
  // Replaying the same approval fails cleanly
  const dup = await post('/api/respond', { id: req1.id, optionId: 'allow' });
  assert.equal(dup.status, 400);

  // Second action prompts again -> reject_once
  await waitFor(() => hub.snapshot().approvals.length === 1 && hub.snapshot().approvals[0].id !== req1.id);
  const req2 = hub.snapshot().approvals[0];
  assert.equal((await post('/api/respond', { id: req2.id, optionId: 'deny' })).status, 200);

  await waitFor(() => c.status === 'completed');
  assert.equal(c.messages.at(-1).text, 'touch one.txt:allowed | touch two.txt:denied');
  assert.equal(hub.snapshot().approvals.length, 0);
  const deniedItem = c.items.find(i => i.command === 'touch two.txt');
  assert.equal(deniedItem.status, 'declined');
  assert.equal(deniedItem.permissionDenied, true);
});

test('turnos protegidos recusam antes do envio se faltar isolamento bwrap; com isolamento, hook e --settings aplicam-se', async t => {
  const blocked = await setup(t, { sandboxCheck: async () => 'AppArmor ou bwrap ausente.' });
  const c1 = await blocked.client.create({ cwd: blocked.dir, model: 'gemini-4-hydrogen', effort: 'low', sandbox: 'plan' });
  await assert.rejects(
    blocked.client.send(c1.id, 'ler', 'blocked-1', { permissionPolicy: { profile: 'read-only', network: false, externalMcp: false, plan: false } }),
    /isolamento exigido.*bwrap ausente/
  );
  assert.equal(c1.turns.length, 0);
  assert.equal(c1.messages.length, 0);

  const ok = await setup(t, { sandboxCheck: async () => null });
  const c2 = await ok.client.create({ cwd: ok.dir, model: 'gemini-4-hydrogen', effort: 'low', sandbox: 'plan' });
  await ok.client.send(c2.id, 'acp-guarded-tools', 'guard-1', { permissionPolicy: { profile: 'read-only', network: false, externalMcp: false, plan: false } });
  await waitFor(() => c2.status === 'completed');
  assert.equal(c2.messages.at(-1).text, 'run_command:ok write_file:denied');

  // Stream-json (Multi) receives --settings without mutating global settings.json
  await ok.client.send(c2.id, 'multi-check', 'multi-1', { permissionRoute: 'multi', sandbox: 'plan' });
  await waitFor(() => c2.turns.length === 2 && c2.status === 'completed');
  const logged = (await readFile(ok.argsLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
  const streamArgs = logged.find(a => a.includes('--input-format'));
  assert.ok(streamArgs.includes('--settings'));
  assert.ok(!streamArgs.includes('--sandbox'), 'turnos protegidos com bwrap não passam --sandbox');
  const parsedSettings = JSON.parse(streamArgs[streamArgs.indexOf('--settings') + 1]);
  assert.equal(parsedSettings.toolPermission, 'request-review');
  assert.equal(parsedSettings.allowNonWorkspaceAccess, false);
  assert.ok(parsedSettings.permissions.allow.includes('command(/usr/bin/bwrap)'));
});

test('ID desconhecido falha de imediato sem criar conversa substituta; modelo indisponível pede nova seleção', async t => {
  const { client, dir } = await setup(t);
  const c = await client.create({ cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  c.threadId = '00000000-0000-4000-8000-000000000000';
  await assert.rejects(client.send(c.id, 'olá', 'missing-id'), /Conversa nativa indisponível/);
  assert.equal(c.threadId, '00000000-0000-4000-8000-000000000000');
  assert.equal(c.status, 'failed');

  // Unavailable model in catalog asks for new selection and preserves history
  const c2 = await client.create({ cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  c2.model = 'gemini-4-argon';
  await assert.rejects(client.send(c2.id, 'olá', 'missing-model'), /já não está disponível.*Escolhe outro modelo/);
  assert.equal(c2.turns.length, 0);
  assert.equal(c2.model, 'gemini-4-argon');
});

test('se ACP não conseguir retomar sessão headless por incompatibilidade, preserva o mesmo ID em stream-json com diagnóstico', async t => {
  const { client, dir } = await setup(t, { env: { FAKE_ACP_FAIL_RESUME: 'compat' } });
  const c = await client.create({ cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  await client.send(c.id, 'inicio headless', 'fb-1', { permissionRoute: 'multi' });
  await waitFor(() => c.status === 'completed');
  const nativeId = c.threadId;

  await client.send(c.id, 'retoma normal', 'fb-2');
  await waitFor(() => c.turns.length === 2 && c.status === 'completed');
  assert.equal(c.threadId, nativeId);
  assert.equal(c.turns[1].transport, 'stream-json');
  assert.ok(c.turns[1].diagnostics.some(d => d.code === 'acp-fallback'));
  assert.match(c.messages.at(-1).text, /STREAM #2/);
});

test('queda a meio de um turno ACP fica incerta sem reenvio automático', async t => {
  const { client, dir } = await setup(t);
  const c = await client.create({ cwd: dir, model: 'gemini-4-hydrogen', effort: 'low' });
  await client.send(c.id, 'acp-drop-midturn', 'drop-1');
  await waitFor(() => c.status === 'uncertain');
  assert.equal(c.turns.length, 1);
  await assert.rejects(client.send(c.id, 'tentar de novo', 'drop-2'), /incerto/);
});

test('deteção de inatividade respeita ferramentas em curso e aprovações pendentes, e termina silêncio total como incerto sem reenvio', async t => {
  // 1. Pending approval is NOT treated as stall
  const w1 = await setup(t, { silenceWarningMs: 80, stallTimeoutMs: 220 });
  const cWait = await w1.client.create({ cwd: w1.dir, model: 'gemini-4-hydrogen', effort: 'low' });
  await w1.client.send(cWait.id, 'acp-two-approvals', 'wait-1');
  await waitFor(() => w1.client.approvals.size === 1);
  await new Promise(r => setTimeout(r, 320));
  assert.equal(cWait.status, 'waiting', 'aprovação pendente não dispara corte por inatividade');
  assert.equal(cWait.turns[0].stalled, undefined);
  await w1.client.interrupt(cWait.id);
  await waitFor(() => cWait.status === 'interrupted');

  // 2. In-progress tool is NOT treated as stall
  const w2 = await setup(t, { silenceWarningMs: 80, stallTimeoutMs: 220 });
  const cTool = await w2.client.create({ cwd: w2.dir, model: 'gemini-4-hydrogen', effort: 'low' });
  await w2.client.send(cTool.id, 'acp-active-tool-hold', 'tool-1');
  await waitFor(() => cTool.items.some(i => i.status === 'inProgress'));
  await new Promise(r => setTimeout(r, 320));
  assert.equal(cTool.status, 'running', 'ferramenta em curso não dispara corte por inatividade');
  await w2.client.interrupt(cTool.id);
  await waitFor(() => cTool.status === 'interrupted');

  // 3. Complete silence with NO active tool or approval warns then marks uncertain without retrying
  const w3 = await setup(t, { silenceWarningMs: 60, stallTimeoutMs: 220 });
  const cStall = await w3.client.create({ cwd: w3.dir, model: 'gemini-4-hydrogen', effort: 'low' });
  await w3.client.send(cStall.id, 'acp-silent-stall', 'stall-1');
  await waitFor(() => cStall.turns[0]?.stalled);
  assert.ok(cStall.turns[0].diagnostics.some(d => d.code === 'no-progress'));
  await waitFor(() => cStall.status === 'uncertain');
  assert.equal(cStall.turns.length, 1);
  assert.match(cStall.error, /deixou de enviar eventos de progresso.*incerto/);
});

test('diagnósticos distinguem recusa por política/hook de aprovação indisponível em headless e política ACP interativa força ask', () => {
  assert.equal(antigravityRefusalKind('tool call denied by pre-tool hook: HYDRAQ: bloqueado'), 'policy-denied');
  assert.equal(antigravityRefusalKind('jetski: no output produced — a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied.'), 'approval-unavailable');
  const dHook = antigravityDiagnostics({ error: 'tool call denied by pre-tool hook: HYDRAQ: só leitura' });
  assert.equal(dHook[0].code, 'permission');
  assert.equal(dHook[0].kind, 'policy-denied');
  const dHeadless = antigravityDiagnostics({ stderr: 'a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied.' });
  assert.equal(dHeadless[0].code, 'permission');
  assert.equal(dHeadless[0].kind, 'approval-unavailable');

  const pol = acpInteractivePolicy('/tmp');
  assert.equal(decide({ toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } } }, pol).decision, 'force_ask');
  assert.equal(decide({ toolCall: { name: 'write_file', args: { Path: '/tmp/a.txt' } } }, pol).decision, 'force_ask');
  const polAccept = acpInteractivePolicy('/tmp', { acceptEdits: true });
  assert.equal(decide({ toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } } }, polAccept).decision, 'force_ask');

  const ps = antigravityProcessSettings({ sandbox: 'workspace-write', guarded: true, routeTools: ['read_dialogue'] });
  assert.equal(ps.toolPermission, 'request-review');
  assert.equal(ps.allowNonWorkspaceAccess, false);
  assert.deepEqual(ps.permissions.allow, ['command(/usr/bin/bwrap)', 'mcp(hydraq/read_dialogue)']);
});

test('ACP releases the cancelled process before resuming the same native conversation', async t => {
  const {client,dir} = await setup(t);
  const c = await client.create({cwd:dir,model:'gemini-4-hydrogen',effort:'low'});
  await client.send(c.id,'acp-active-tool-hold','first');
  await waitFor(()=>c.items.some(item=>item.status==='inProgress'));
  const nativeId=c.threadId;
  await client.interrupt(c.id);
  await waitFor(()=>c.turns[0].processClosed && !client.session);
  assert.equal(c.turns[0].nativeStopConfirmed,true);
  await client.send(c.id,'continua','next');
  await waitFor(()=>c.status==='completed');
  assert.equal(c.threadId,nativeId);
});
