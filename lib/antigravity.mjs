import {turnPermissions} from './permissions.mjs';
import { commandSandboxProblem } from './command-sandbox.mjs';
import { AcpRpc } from './acp-rpc.mjs';
import { nativeCatalogQuery, stopCatalogQueries } from './native-catalog.mjs';
import { guardPaths, ensureGuard, openGuard, closeGuard, guardDecisions, hydraPolicy, readOnlyPolicy, acpInteractivePolicy, ensureMcpRoute, openRoute, closeRoute } from './antigravity-guard.mjs';
import { writeHistory } from './state-store.mjs';
import { imageText, imageContent, imageRecords, messageImages } from './attachments.mjs';
import { withoutCursorCredentials } from './cursor-auth.mjs';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdir, readFile, realpath, stat, open } from 'node:fs/promises';
import { statSync, constants as fsConstants } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { summarizeProgress, taskPlan } from './progress.mjs';
import { observeAction } from './turn-facts.mjs';
import { antigravityDiagnostics, antigravityPermissionError, antigravityRefusalKind, antigravityEmptyError, nativeErrorText } from './antigravity-diagnostics.mjs';

const active = new Set(['starting', 'running', 'waiting']);
const now = () => new Date().toISOString();
const limit = value => String(value ?? '').slice(-60_000);
const clip = (value, max = 20_000) => String(value ?? '').slice(0, max);
const effortsOrder = ['low', 'medium', 'high', 'xhigh', 'max'];
// Accept future native families too. Custom providers are rejected by checkAntigravitySettings.
const nativeFamily = /^(?:(?:gemini|claude|gemma|gpt)-[a-z0-9.]+(?:-[a-z0-9.]+)*|(?=[\w.-]*\d)[a-z][a-z0-9]*(?:-[a-z0-9.]+)+)$/;
const effortSuffix = /^(.+)-(low|medium|high|xhigh|max)$/;
const usageKeys = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'thinking_tokens', 'total_tokens'];
// agy keeps each step's thinking summary in its own transcript, not in the stream HYDRAQ reads.
const THOUGHT_SIZE = 200_000, TRANSCRIPT_READ = 8_000_000;
const ZERO_NATIVE_USAGE = Object.freeze({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, thinking_tokens: 0, total_tokens: 0 });
const fileTools = new Set(['write_to_file', 'write_file', 'replace_file_content', 'multi_replace_file_content', 'edit_file', 'create_file', 'delete_file', 'sed_file', 'notebook_edit']);
const webTools = new Set(['search_web', 'read_url_content']);
const optionValues = option => (option?.options || []).flatMap(entry => entry.options || [entry]).filter(entry => typeof entry.value === 'string');

/** Per-process --settings policy for HYDRAQ's headless stream-json agy child; never written to global settings.json. */
export function antigravityProcessSettings({ sandbox = 'workspace-write', guarded = false, hydraWrite = false, routeTools = [] } = {}) {
  const allow = [];
  if (guarded) allow.push('command(/usr/bin/bwrap)');
  for (const name of routeTools || []) if (typeof name === 'string' && name) allow.push(`mcp(hydraq/${name})`);
  return {
    toolPermission: 'request-review',
    allowNonWorkspaceAccess: false,
    ...(sandbox === 'accept-edits' || hydraWrite ? { agentMode: 'accept-edits' } : {}),
    ...(allow.length ? { permissions: { allow } } : {}),
  };
}

export function parseAntigravityModels(output) {
  const models = new Map();
  const clean = stripVTControlCharacters(String(output ?? ''));
  for (const rawLine of clean.split(/\r\n|[\r\n]/)) {
    const line = rawLine.replace(/^[\s⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]+/, '').trim();
    const entry = /^(\S+)\s+(.+)$/.exec(line);
    if (!entry || !nativeFamily.test(entry[1])) continue;
    const suffix = effortSuffix.exec(entry[1]);
    const id = suffix ? suffix[1] : entry[1];
    const effort = suffix ? suffix[2] : (/\((low|medium|high|xhigh|max)\)$/i.exec(entry[2])?.[1]?.toLowerCase() || 'medium');
    if (!models.has(id)) {
      models.set(id, {
        id,
        name: entry[2].replace(/\s*\((?:Low|Medium|High|Xhigh|Max)\)$/i, '').trim(),
        description: 'Catálogo do Antigravity original · sessão existente',
        efforts: [],
        slugs: {},
        defaultEffort: effort,
        supportsReasoningEffortUpdates: null,
      });
    }
    const model = models.get(id);
    if (!model.efforts.includes(effort)) model.efforts.push(effort);
    model.slugs[effort] = entry[1];
  }
  for (const model of models.values()) {
    model.efforts.sort((a, b) => effortsOrder.indexOf(a) - effortsOrder.indexOf(b));
    model.defaultEffort = model.efforts.includes('high') ? 'high' : model.efforts.at(-1);
  }
  if (!models.size) throw new Error('O agy não devolveu um catálogo nativo reconhecido. Confirma a sessão no CLI original.');
  return [...models.values()];
}

export function nativeTurnUsage(total, baseline) {
  if (!total || !baseline) return null;
  const delta = {};
  for (const key of usageKeys) {
    const current = total[key] ?? (key === 'total_tokens' ? (total.input_tokens ?? 0) + (total.output_tokens ?? 0) : undefined);
    const before = baseline[key] ?? (key === 'total_tokens' ? (baseline.input_tokens ?? 0) + (baseline.output_tokens ?? 0) : 0);
    if (!Number.isFinite(current) || !Number.isFinite(before) || current < before) return null;
    delta[key] = current - before;
  }
  return delta;
}

export async function checkAntigravitySettings(settingsFile) {
  let settings;
  try { settings = JSON.parse(await readFile(settingsFile, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('Não foi possível verificar as opções de créditos do Antigravity.');
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Configuração do Antigravity inválida.');
  if (settings.useG1Credits !== undefined && settings.useG1Credits !== false) throw new Error('Desativa Use G1 Credits no agy (/settings) para usar apenas a quota do plano. O HYDRAQ não altera esta opção global.');
  if (settings.customModels && Object.keys(settings.customModels).length) throw new Error('Esta integração aceita apenas o catálogo nativo, sem modelos personalizados com API.');
}

function classifyToolStep(step, item) {
  const info = step.tool_info || {};
  const subagentInfo = step.subagent_info;
  const name = step.tool_name || info.name || (subagentInfo ? 'invoke_subagent' : 'Ferramenta');
  const params = info.parameters || {};
  const errorMessage = info.error?.message || (typeof info.error === 'string' ? info.error : '');
  const permissionDenied = antigravityPermissionError(info.error);
  const refusalKind = permissionDenied ? antigravityRefusalKind(info.error) : null;
  const status = info.error ? 'failed' : step.state === 'DONE' ? 'completed' : 'inProgress';
  const rawOutput = [info.output, errorMessage].filter(Boolean).join('\n');

  Object.assign(item, {
    tool: name,
    server: 'Antigravity',
    status,
    permissionDenied,
    ...(refusalKind ? { refusalKind } : {}),
    aggregatedOutput: limit(rawOutput),
    parameters: params,
    error: info.error,
  });

  if (subagentInfo || name === 'invoke_subagent') {
    const subagents = subagentInfo?.subagents || params.Subagents || [];
    const labels = Array.isArray(subagents)
      ? subagents.map(s => s.role || s.Role || s.type_name || s.TypeName).filter(Boolean)
      : [];
    item.type = 'subagent';
    item.subagents = labels;
    item.detail = labels.join(', ') || 'Subagente';
  } else if (name === 'run_command') {
    item.type = 'commandExecution';
    item.command = params.CommandLine || params.command || name;
  } else if (fileTools.has(name)) {
    item.type = 'fileChange';
    const target = params.TargetFile || params.Path || params.file_path || params.path || name;
    const snippet = params.ReplacementContent ?? params.CodeContent ?? '';
    item.changes = [{ path: String(target), diff: limit(snippet) }];
  } else if (webTools.has(name)) {
    item.type = 'webSearch';
    item.query = params.query || params.Url || params.url || name;
  } else {
    item.type = 'mcpToolCall';
    if (name === 'call_mcp_tool') { item.server = params.ServerName || item.server; item.tool = params.ToolName || name; }
    const target = params.AbsolutePath || params.SearchPath || params.DirectoryPath || params.Query || '';
    if (target && !item.aggregatedOutput) item.summary = String(target);
  }
}

function isNotFoundError(error) {
  return error?.rpcCode === -32002 || /session not found|conversation\b[^\n]*not found/i.test(String(error?.message || error || ''));
}

function formatNotFoundError(raw) {
  return `Conversa nativa indisponível no agy (${raw}). O histórico foi preservado e nenhuma conversa nova foi criada.`;
}

/**
 * Original agy client. Uses `agy acp` in Normal chat for native interactive approvals and
 * `stream-json` headless for Multi, Hydra and internal turns, preserving the same native conversation ID.
 */
export class Antigravity extends EventEmitter {
  constructor({ dataDir, defaultCwd, executable = process.env.HYDRAQ_AGY_BIN || 'agy', prefixArgs = [], env = process.env, settingsFile = path.join(os.homedir(), '.gemini/antigravity-cli/settings.json'), hooksFile, guardDirectory, guardNode = process.execPath, mcpFile, routeDirectory, brainDirectory = path.join(path.dirname(settingsFile), 'brain'), acp, sandboxCheck, initTimeoutMs = 30_000, silenceWarningMs = 120_000, stallTimeoutMs = 600_000 }) {
    super();
    Object.assign(this, { dataDir, defaultCwd, executable, prefixArgs, settingsFile, guardNode, brainDirectory, initTimeoutMs, silenceWarningMs, stallTimeoutMs });
    this.acpEnabled = acp === undefined ? prefixArgs.length === 0 : Boolean(acp);
    this.sandboxCheck = sandboxCheck === undefined ? (prefixArgs.length ? null : commandSandboxProblem) : sandboxCheck;
    this.env = withoutCursorCredentials(env);
    for (const key of ['GEMINI_API_KEY','GOOGLE_API_KEY','GOOGLE_GENAI_USE_VERTEXAI','GOOGLE_APPLICATION_CREDENTIALS','ANTHROPIC_API_KEY','OPENAI_API_KEY','OPENAI_BASE_URL','ANTHROPIC_BASE_URL']) delete this.env[key];
    // The guard lives in the agy configuration of the HOME agy runs with; a wrapped or simulated agy only gets one when given.
    const guard = prefixArgs.length ? {} : guardPaths(this.env.HOME || os.homedir());
    this.hooksFile = hooksFile ?? guard.hooksFile ?? null;
    this.guardDirectory = guardDirectory ?? guard.directory ?? null;
    this.mcpFile = mcpFile ?? guard.mcpFile ?? null;
    this.routeDirectory = routeDirectory ?? guard.routeDirectory ?? null;
    this.conversations = [];
    this.models = [];
    this.approvals = new Map();
    this.connection = 'disconnected';
    this.connectionError = null;
    this.account = null;
    this.saveChain = Promise.resolve();
    this.session = null;
    this.closing = false;
  }

  async load() {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    try {
      const saved = JSON.parse(await readFile(path.join(this.dataDir, 'state.json'), 'utf8'));
      if (!Array.isArray(saved.conversations)) throw new Error('Histórico inválido.');
      this.conversations = saved.conversations;
      for (const conversation of this.conversations) {
        conversation.messages = conversation.messages.filter(message => message.role !== 'assistant' || message.text?.trim());
        for (const turn of conversation.turns || []) {
          for (const interaction of turn.interactions || []) if (['pending', 'responding'].includes(interaction.status)) interaction.status = 'expired';
        }
        if (active.has(conversation.status)) {
          conversation.status = 'uncertain';
          conversation.turnId = null;
          conversation.error = 'O HYDRAQ terminou sem confirmar o resultado. O pedido não foi reenviado.';
          for (const turn of conversation.turns) if (active.has(turn.status)) turn.status = 'uncertain';
          for (const message of conversation.messages) message.streaming = false;
        }
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // No turn survives a restart: a rule left by one that was cut short would keep the terminal restricted.
    for (const conversation of this.conversations) if (conversation.threadId) {
      if (this.guardDirectory) closeGuard(this.guardDirectory, conversation.threadId);
      if (this.routeDirectory) closeRoute(this.routeDirectory, conversation.threadId);
    }
  }

  snapshot() {
    return {
      connection: this.connection,
      connectionError: this.connectionError,
      account: this.account,
      models: this.models.map(({ slugs, ...model }) => model),
      defaultCwd: this.defaultCwd,
      capabilities: { steer: false, nativeApprovals: Boolean(this.acpEnabled), permissionProfiles: ['read-only', 'project'] },
      conversations: this.conversations.map(c => ({
        ...c,
        turns: c.turns.map(t => ({ ...t, diagnostics: t.diagnostics || this.#turnDiagnostics(c, t) })),
        progress: summarizeProgress(c),
      })),
      approvals: [...this.approvals.values()].map(({ session, nativeId, interaction, ...request }) => request),
    };
  }

  #turnDiagnostics(c, turn, stderr = '', error) {
    const items = c.items.filter(i => i.turnId === turn.id && i.permissionDenied);
    const text = turn.finalAnswer || c.messages.filter(m => m.role === 'assistant' && (m.turnId && m.turnId === turn.id || m.requestId && m.requestId === turn.requestId)).map(m => m.text).join('');
    return antigravityDiagnostics({
      error: error ?? turn.facts?.error ?? (turn === c.turns.at(-1) ? c.error : null),
      stderr,
      declined: Math.max(turn.facts?.declined || 0, Object.values(turn.actionFacts || {}).filter(a => a.declined).length, items.length),
      tools: items.map(i => [i.tool, i.command].filter(Boolean).join(' · ')),
      refusalKinds: items.map(i => i.refusalKind || antigravityRefusalKind(i.error)).filter(Boolean),
      stalled: turn.stalled || null,
      transportNote: turn.transportFallback || null,
      empty: ['completed', 'failed'].includes(turn.status) && !text.trim(),
    });
  }

  #refreshDiagnostics(session) {
    const { conversation: c, turn } = session;
    if (!turn) return;
    const diagnostics = this.#turnDiagnostics(c, turn, session.turnStderr || '', session.resultError);
    for (const previous of turn.diagnostics || []) if (previous.source === 'stderr' && !diagnostics.some(d => d.code === previous.code)) diagnostics.push(previous);
    if (JSON.stringify(turn.diagnostics) !== JSON.stringify(diagnostics)) { turn.diagnostics = diagnostics; this.changed(); }
  }

  changed() {
    this.historyRevision = (this.historyRevision || 0) + 1;
    if (!this.changeTimer) this.changeTimer = setTimeout(() => { this.changeTimer = null; this.emit('state', this.snapshot()); }, 75);
    if (!this.saveTimer) this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persist().catch(error => { this.connectionError = `Não foi possível guardar o histórico: ${error.message}`; this.emit('state', this.snapshot()); });
    }, 600);
  }

  persist() {
    const contents = JSON.stringify({ version: 1, conversations: this.conversations }, null, 2);
    this.saveChain = this.saveChain.catch(() => {}).then(async () => {
      await writeHistory(this.dataDir, contents);
    });
    return this.saveChain;
  }

  async connect() {
    if (this.connection === 'connecting') throw new Error('A ligação ao Antigravity já está em curso.');
    this.connection = 'connecting'; this.connectionError = null; this.changed();
    try {
      await this.refreshCatalog();
      this.connection = 'connected';
    } catch (error) {
      this.connection = 'disconnected'; this.models = []; this.account = null; this.connectionError = error.message;
      this.changed(); throw error;
    }
    this.changed(); return this.snapshot();
  }

  async refreshCatalog() {
    await checkAntigravitySettings(this.settingsFile);
    const output = await nativeCatalogQuery(this, ['models']);
    const models = parseAntigravityModels(output);
    this.models = models;
    this.account = { type: 'native', planType: 'Sessão do agy · catálogo confirmado' };
    return models;
  }

  async readQuotas(timeoutMs) {
    const output = await nativeCatalogQuery(this, ['--print', '/usage', '--output-format', 'json'], { timeoutMs });
    let result; try { result = JSON.parse(output); } catch { throw Error('O agy não devolveu quotas em JSON.'); }
    if (result.status !== 'SUCCESS' || result.command?.name !== 'usage' || result.num_turns !== 0)
      throw Error('Esta versão do agy não confirmou a consulta nativa de quotas.');
    return result.command.data;
  }

  conversation(id) { const c = this.conversations.find(c => c.id === id); if (!c) throw new Error('Conversa não encontrada.'); return c; }
  #ready() { if (this.connection !== 'connected') throw new Error('Liga primeiro o Antigravity. Se necessário, inicia sessão no agy original.'); }

  async create({ cwd, model, effort, sandbox = 'workspace-write' }) {
    this.#ready();
    const selected = this.models.find(m => m.id === model);
    if (!selected || (effort && !selected.efforts.includes(effort))) throw new Error('Escolhe modelo e raciocínio do catálogo do Antigravity.');
    if (!['workspace-write', 'accept-edits', 'plan'].includes(sandbox)) throw new Error('No Antigravity escolhe execução, aceitação de edições ou planeamento nativo.');
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('Indica o caminho absoluto do projeto.');
    const folder = await realpath(cwd);
    if (!(await stat(folder)).isDirectory()) throw new Error('O projeto não é uma pasta.');
    const c = { id: randomUUID(), provider: 'antigravity', threadId: null, turnId: null, title: 'Nova conversa', cwd: folder, model, effort: effort || selected.defaultEffort, sandbox, status: 'idle', createdAt: now(), updatedAt: now(), messages: [], items: [], turns: [], diff: '', error: null };
    this.conversations.unshift(c); await this.persist(); this.changed(); return c;
  }

  async send(id, text, requestId, settings = {}) {
    this.#ready();
    if (typeof text !== 'string' || !text.trim()) throw new Error('Escreve um pedido.');
    if (typeof requestId !== 'string' || !requestId || requestId.length > 100) throw new Error('Identificador do pedido inválido.');
    const c = this.conversation(id);
    const shown = (settings.displayText ?? text).trim();
    const previous = c.messages.find(m => m.requestId === requestId);
    if (previous) { if (previous.text !== shown) throw new Error('Identificador já usado para outro texto.'); return { accepted: true, duplicate: true }; }
    if (this.submitting || this.conversations.some(conv => active.has(conv.status))) throw new Error('Já há uma tarefa em curso.');
    if (c.status === 'uncertain') throw new Error('O resultado anterior é incerto. Cria outra conversa para evitar repetição de trabalho.');
    const wantedModel = settings.model ?? c.model;
    const model = this.models.find(m => m.id === wantedModel);
    if (!model) throw new Error(`O modelo «${wantedModel}» já não está disponível no catálogo atual do Antigravity. Escolhe outro modelo para continuar; a conversa e o histórico foram preservados.`);
    const effort = settings.effort ?? (model.efforts.includes(c.effort) ? c.effort : model.defaultEffort);
    if (!model.slugs[effort]) throw new Error('Combinação de modelo e raciocínio indisponível no Antigravity.');
    const sandbox = settings.sandbox ?? c.sandbox;
    if (!['workspace-write', 'accept-edits', 'plan'].includes(sandbox)) throw new Error('Modo de acesso inválido no Antigravity.');
    // The private Hydra environment of older tasks is gone, and with it the native session these conversations lived in.
    if (c.claudexHome) throw new Error('Esta conversa do agy vivia no ambiente privado antigo do Hydra, que foi retirado, e não pode continuar. Começa uma conversa nova.');
    this.submitting = true;
    try {
      await checkAntigravitySettings(this.settingsFile);
      const slug = model.slugs[effort];
      const route = settings.internal === 'claudex' ? settings.contextMcp?.route || null : null;
      const hydraWrite = settings.internal === 'claudex' && settings.hydraWrite === true && sandbox === 'workspace-write';
      const strict = Boolean(settings.permissionPolicy && settings.permissionPolicy.profile !== 'native');
      const guarded = sandbox === 'plan' || hydraWrite || strict;
      if (guarded && (!this.hooksFile || !this.guardDirectory)) throw new Error('Este pedido precisa da proteção de planeamento do Antigravity.');
      if (settings.internal === 'claudex' && (!route || !guarded || !this.mcpFile || !this.routeDirectory)) throw new Error('O Hydra com o Antigravity precisa da proteção só de leitura e do servidor MCP da HYDRAQ nesta conversa.');
      if (guarded && this.sandboxCheck) {
        const sandboxPolicy = strict ? { network: settings.permissionPolicy.network, protectedPaths: settings.permissionContext?.protectedPaths || [] } : null;
        const problem = await this.sandboxCheck(c.cwd, { policy: sandboxPolicy });
        if (problem) throw new Error(`O isolamento exigido para este turno protegido está indisponível: ${problem}`);
      }
      const wantAcp = Boolean(this.acpEnabled && !settings.internal && settings.permissionRoute !== 'multi' && !settings.dual && settings.transport !== 'stream-json');
      const needsHook = guarded || (wantAcp && Boolean(this.hooksFile && this.guardDirectory));
      if (needsHook) await ensureGuard({ hooksFile: this.hooksFile, directory: this.guardDirectory, node: this.guardNode }).catch(error => { throw new Error(`Não foi possível ativar a proteção só de leitura do agy: ${error.message}`); });
      if (route) await ensureMcpRoute({ mcpFile: this.mcpFile, directory: this.routeDirectory, node: this.guardNode }).catch(error => { throw new Error(`Não foi possível registar o servidor MCP do Hydra no agy: ${error.message}`); });
      else if (c.threadId && this.guardDirectory) closeGuard(this.guardDirectory, c.threadId);

      const imageDirectory = settings.imageDirectory ?? (this.session?.conversation === c ? this.session.imageDirectory : undefined);
      const processSettings = antigravityProcessSettings({ sandbox, guarded, hydraWrite, routeTools: route ? settings.contextMcp?.names : [] });
      const settingsJson = JSON.stringify(processSettings);
      const reusingStreamProcess = !wantAcp && Boolean(
        this.session?.transport === 'stream-json' && !this.session.stopping &&
        this.session.cwd === c.cwd && this.session.conversation === c && this.session.slug === slug &&
        this.session.sandbox === sandbox && this.session.imageDirectory === imageDirectory &&
        this.session.permissionKey === JSON.stringify(settings.permissionPolicy) &&
        this.session.settingsJson === settingsJson && this.session.guarded === guarded
      );
      const baseline = reusingStreamProcess
        ? (c.nativeUsage ? { ...c.nativeUsage } : null)
        : (!c.threadId ? { ...ZERO_NATIVE_USAGE } : (c.nativeUsage ? { ...c.nativeUsage } : null));

      c.model = model.id; c.effort = effort; c.sandbox = sandbox; c.error = null; c.status = 'starting'; c.turnId = randomUUID(); c.updatedAt = now();
      const turn = {
        id: c.turnId, requestId, model: c.model, effort, sandbox, status: 'starting', delivery: 'preparing',
        transport: wantAcp ? 'acp' : 'stream-json',
        startedAt: now(), completedAt: null, lastEventAt: now(), usage: null,
        nativeUsageBaseline: baseline, nativeTurnUsage: null, interactions: [],
        ...(settings.internal ? { internal: settings.internal } : {}),
        ...(guarded ? { readOnlyGuard: !hydraWrite, hydraWrite } : {}),
      };
      Object.assign(turn, turnPermissions(settings));
      if (settings.projectDelivery) turn.projectDelivery = settings.projectDelivery;
      c.turns.push(turn);
      if (settings.images?.length) turn.inputAttachments = imageRecords(settings.images);
      c.messages.push({ id: randomUUID(), requestId, role: 'user', text: shown, at: now(), model: c.model, effort, turnId: turn.id, ...(settings.internal ? { internal: settings.internal } : {}), ...(settings.handoffContext ? { handoffContext: settings.handoffContext } : {}) });
      if (messageImages(settings).length) c.messages.at(-1).attachments = imageRecords(messageImages(settings));
      if (settings.projectContext) c.messages.at(-1).projectContext = settings.projectContext;
      if (settings.contextImages?.length) c.messages.at(-1).contextImages = settings.contextImages;
      if (c.title === 'Nova conversa' && !settings.internal) c.title = shown.replace(/\s+/g, ' ').slice(0, 66);
      this.changed();

      const ctx = { c, turn, text, settings, model, effort, slug, sandbox, route, hydraWrite, strict, guarded, imageDirectory, settingsJson };
      if (wantAcp) return await this.#runAcpTurn(ctx);
      return await this.#runStreamTurn(ctx);
    } finally { this.submitting = false; }
  }

  #buildGuardPolicy({ c, settings, route, hydraWrite, strict, guarded, sandbox, acp = false }) {
    if (guarded) {
      return {
        ...(route ? hydraPolicy(settings.contextMcp.names, { write: hydraWrite, cwd: c.cwd, origin: c.workspaceOrigin || null }) : readOnlyPolicy(c.cwd)),
        ...(strict ? { strict: true, write: settings.permissionPolicy.profile === 'project', plan: settings.permissionPolicy.plan, network: settings.permissionPolicy.network, externalMcp: settings.internal !== 'claudex' && settings.permissionPolicy.externalMcp, context: settings.permissionContext } : {}),
      };
    }
    if (acp) return acpInteractivePolicy(c.cwd, { acceptEdits: sandbox === 'accept-edits' });
    return null;
  }

  async #runAcpTurn(ctx) {
    const { c, turn, text, settings, model, effort, sandbox, strict, guarded, imageDirectory } = ctx;
    const hadThreadId = Boolean(c.threadId);
    try {
      await this.persist();
      if (turn.cancelRequested) return { accepted: true, interrupted: true };
      const canReuse = Boolean(
        this.session?.transport === 'acp' && !this.session.stopping && !this.session.rpc.ended &&
        this.session.conversation === c && this.session.cwd === c.cwd && this.session.imageDirectory === imageDirectory
      );
      if (!canReuse && this.session) await this.#retire();
      if (turn.cancelRequested) return { accepted: true, interrupted: true };

      let session = this.session;
      if (!session) {
        session = await this.#startAcp(c, turn, imageDirectory, guarded);
      } else {
        session.turn = turn; session.phase = 'preparing'; session.stopping = false;
        session.guarded = guarded; session.publicTail = ''; session.thought = null; session.thoughtTail = '';
        session.turnStderr = ''; session.resultError = null;
      }
      if (turn.cancelRequested) return { accepted: true, interrupted: true };

      // Configure model, effort (when advertised by configOptions) and mode before sending prompt.
      await this.#configureAcp(session, { model, effort, sandbox, strict });
      if (turn.cancelRequested) return { accepted: true, interrupted: true };

      if (this.guardDirectory && c.threadId) {
        const policy = this.#buildGuardPolicy({ ...ctx, acp: true });
        if (policy) {
          await openGuard(this.guardDirectory, c.threadId, policy).catch(error => {
            throw new Error(`a proteção do agy não ficou ativa (${error.message})`);
          });
          session.guard = c.threadId;
        }
      }
      await this.turnQuotas?.begin(this, turn, model);
      if (turn.cancelRequested) { this.#releaseGuard(session); return { accepted: true, interrupted: true }; }

      // Persist the ambiguity boundary before sending any prompt bytes. A crash never causes replay.
      turn.delivery = 'sending'; turn.lastEventAt = now();
      if (c.status === 'starting') { c.status = 'running'; turn.status = 'running'; }
      await this.persist();
      if (turn.cancelRequested) { this.#releaseGuard(session); return { accepted: true, interrupted: true }; }

      session.phase = 'prompt';
      this.#armWatchdog(session);
      const promptBlocks = [{ type: 'text', text: text.trim() }];
      if (settings.images?.length) {
        if (session.supportsImages) promptBlocks.push(...imageContent(settings.images, 'cursor'));
        else promptBlocks[0].text = imageText(text.trim(), settings.images);
      }
      session.rpc.call('session/prompt', { sessionId: c.threadId, prompt: promptBlocks }, 0)
        .then(result => {
          if (!active.has(turn.status)) return;
          this.#applyAcpUsage(c, turn, result?.usage);
          if (result?.stopReason === 'end_turn') this.#finishAcp(session, 'completed');
          else if (result?.stopReason === 'cancelled') { turn.nativeStopConfirmed = true; this.#finishAcp(session, 'interrupted'); }
          else this.#finishAcp(session, 'failed', `O Antigravity terminou com ${clip(result?.stopReason || 'resultado inválido', 100)}.`);
        })
        .catch(error => {
          if (!active.has(turn.status)) return;
          if (session.stopping) this.#finishAcp(session, 'interrupted');
          else this.#finishAcp(session, error.nativeResponse ? 'failed' : 'uncertain', error.message);
        });
      this.changed();
      return { accepted: true };
    } catch (error) {
      if (turn.cancelRequested && turn.delivery === 'preparing') {
        if (this.session?.conversation === c) this.#releaseGuard(this.session);
        return { accepted: true, interrupted: true };
      }
      // If resuming an existing headless session over ACP failed due to a transport/compatibility limitation
      // BEFORE any prompt bytes were sent (not session-not-found, not missing model/effort, not guard failure),
      // preserve the same native session ID in stream-json with an explicit diagnostic note.
      if (hadThreadId && turn.delivery === 'preparing' && error.acpFallbackEligible) {
        if (this.session?.conversation === c) await this.#retire().catch(() => {});
        turn.transport = 'stream-json';
        turn.transportFallback = {
          message: 'O ACP não conseguiu retomar esta sessão; a conversa continuou em stream-json com o mesmo ID nativo.',
          detail: error.message,
        };
        this.#refreshDiagnostics({ conversation: c, turn });
        return await this.#runStreamTurn(ctx);
      }
      if (this.session?.conversation === c) {
        this.#clearWatchdog(this.session);
        this.#releaseGuard(this.session);
        if (turn.delivery === 'preparing') await this.#retire().catch(() => {});
      }
      if (active.has(c.status)) {
        c.status = turn.delivery === 'sending' ? 'uncertain' : 'failed';
        turn.status = c.status; turn.completedAt = now(); c.turnId = null;
      }
      if (!c.error) {
        c.error = turn.delivery === 'sending'
          ? `Sem confirmação do agy: ${error.message}. O pedido não foi reenviado.`
          : error.message;
      }
      this.#refreshDiagnostics({ conversation: c, turn });
      this.changed(); await this.persist(); throw error;
    }
  }

  async #startAcp(c, turn, imageDirectory, guarded) {
    const args = [...this.prefixArgs, 'acp', ...(imageDirectory ? ['--add-dir', imageDirectory] : [])];
    const rpc = new AcpRpc({
      executable: this.executable,
      args,
      cwd: c.cwd,
      env: this.env,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
    const session = {
      transport: 'acp', cwd: c.cwd, rpc, conversation: c, imageDirectory, guarded,
      turn, phase: 'preparing', stopping: false, retiring: false, supportsImages: false,
      publicTail: '', thought: null, thoughtTail: '', guard: null, route: null,
      turnStderr: '', resultError: null, configOptions: null,
      silenceTimer: null, stallTimer: null, stopTimer: null, transcript: null, thoughts: null,
    };
    this.session = session;
    rpc.on('notification', message => this.#acpNotification(session, message));
    rpc.on('request', message => this.#acpRequest(session, message));
    rpc.on('lost', error => {
      if (session.retiring) { this.#expireApprovals(session); return; }
      if (active.has(session.turn?.status)) {
        const status = session.turn.guardViolation ? 'failed' : session.stopping ? 'interrupted' : session.turn.delivery === 'sending' ? 'uncertain' : 'failed';
        this.#finishAcp(session, status, session.turn.guardViolation || (session.stopping ? null : error.message));
      }
      this.#expireApprovals(session);
      this.#clearWatchdog(session);
      this.#releaseGuard(session);
      if (this.session === session) this.session = null;
    });
    try {
      const initResult = await rpc.call('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'hydraq', version: '0.1.0' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      }, this.initTimeoutMs);
      session.supportsImages = initResult?.agentCapabilities?.promptCapabilities?.image === true;
      if (session.stopping || turn.cancelRequested || !active.has(turn.status)) throw new Error('Preparação do Antigravity interrompida.');

      let sessResult;
      if (c.threadId) {
        try {
          sessResult = await rpc.call('session/resume', { sessionId: c.threadId, cwd: c.cwd, mcpServers: [] }, this.initTimeoutMs);
        } catch (resumeError) {
          if (isNotFoundError(resumeError)) throw new Error(formatNotFoundError(resumeError.message));
          if (resumeError.rpcCode === -32601) {
            try {
              sessResult = await rpc.call('session/load', { sessionId: c.threadId, cwd: c.cwd, mcpServers: [] }, this.initTimeoutMs);
            } catch (loadError) {
              if (isNotFoundError(loadError)) throw new Error(formatNotFoundError(loadError.message));
              throw Object.assign(new Error(loadError.message), { acpFallbackEligible: true });
            }
          } else {
            throw Object.assign(new Error(resumeError.message), { acpFallbackEligible: true });
          }
        }
        if (sessResult?.sessionId && sessResult.sessionId !== c.threadId) {
          throw new Error('O agy não retomou a conversa esperada. Nenhum pedido será reenviado.');
        }
      } else {
        sessResult = await rpc.call('session/new', { cwd: c.cwd, mcpServers: [] }, this.initTimeoutMs);
        if (typeof sessResult?.sessionId !== 'string' || !sessResult.sessionId) {
          throw new Error('O agy ACP não confirmou o identificador da sessão.');
        }
        c.threadId = sessResult.sessionId;
        await this.persist();
      }
      session.configOptions = sessResult?.configOptions || null;
      this.#attachTranscript(session, c.threadId);
      return session;
    } catch (error) {
      session.retiring = true;
      await rpc.close().catch(() => {});
      if (this.session === session) this.session = null;
      if (c.threadId && !error.acpFallbackEligible && !isNotFoundError(error) && !turn.cancelRequested && !/não retomou a conversa esperada|Preparação do Antigravity interrompida/i.test(error.message)) {
        error.acpFallbackEligible = true;
      }
      throw error;
    }
  }

  async #configureAcp(session, { model, effort, sandbox, strict }) {
    const { rpc, conversation: c } = session;
    const targetMode = sandbox === 'accept-edits' ? 'accept-edits' : (sandbox === 'plan' && !strict) ? 'plan' : 'default';
    let options = session.configOptions;

    const applyOption = async (configId, value, missingError) => {
      if (session.stopping || !active.has(c.status)) throw new Error('Preparação do Antigravity interrompida.');
      const current = options?.find(o => o.id === configId);
      if (current && optionValues(current).length && !optionValues(current).some(o => o.value === value)) {
        throw new Error(missingError);
      }
      const res = await rpc.call('session/set_config_option', { sessionId: c.threadId, configId, value }, this.initTimeoutMs);
      if (Array.isArray(res?.configOptions)) options = res.configOptions;
      const updated = options?.find(o => o.id === configId);
      if (updated && updated.currentValue !== value) throw new Error(missingError);
      return options;
    };

    await applyOption('model', model.id, `O modelo «${model.id}» já não está disponível na sessão ACP do Antigravity. Escolhe outro modelo para continuar; a conversa e o histórico foram preservados.`);
    const thoughtOption = options?.find(o => o.id === 'thought_level');
    if (thoughtOption) {
      await applyOption('thought_level', effort, `O nível de raciocínio «${effort}» está indisponível para o modelo «${model.id}» no Antigravity.`);
    }
    const modeOption = options?.find(o => o.id === 'mode');
    if (modeOption) {
      await applyOption('mode', targetMode, `O modo «${targetMode}» está indisponível na sessão ACP do Antigravity.`);
    }
    session.configOptions = options;
    c.permissionMode = targetMode;
  }

  #acpMessage(session, text, final = false) {
    const sanitized = session.rpc.streamText((session.publicTail || '') + text, final);
    session.publicTail = sanitized.tail;
    text = sanitized.visible;
    if (!text) return;
    const { conversation: c, turn } = session;
    let message = c.messages.findLast(m => m.role === 'assistant' && m.turnId === turn.id && m.streaming);
    if (!message) {
      message = { id: randomUUID(), role: 'assistant', turnId: turn.id, requestId: turn.requestId, model: turn.model, effort: turn.effort, phase: 'commentary', streaming: true, text: '', at: now(), ...(turn.internal ? { internal: turn.internal } : {}) };
      c.messages.push(message);
    }
    if (message.text.length + text.length > 1_000_000) throw new Error('Resposta pública do Antigravity demasiado grande.');
    message.text += text;
  }

  #acpThought(session, text) {
    const { conversation: c, turn } = session;
    const sanitized = session.rpc.streamText((session.thoughtTail || '') + text);
    session.thoughtTail = sanitized.tail;
    let item = session.thought;
    if (!item) {
      item = { id: `${turn.id}:thinking:${randomUUID()}`, turnId: turn.id, type: 'reasoning', summary: '', summarySource: 'antigravity-acp', status: 'inProgress', at: now() };
      c.items.push(item);
      if (c.items.length > 200) c.items.shift();
      session.thought = item;
    }
    if (item.summary.length + sanitized.visible.length <= THOUGHT_SIZE) item.summary += sanitized.visible;
  }

  #closeAcpThought(session, status = 'completed') {
    const item = session.thought;
    if (!item) return;
    if (session.thoughtTail && session.rpc) {
      const rest = session.rpc.streamText(session.thoughtTail, true).visible;
      if (item.summary.length + rest.length <= THOUGHT_SIZE) item.summary += rest;
    }
    session.thought = null; session.thoughtTail = '';
    if (item.status === 'inProgress') { item.status = status; if (status === 'completed') item.completedAt = now(); }
  }

  #acpTool(session, update) {
    const { conversation: c, turn } = session;
    const id = `${turn.id}:${update.toolCallId}`;
    let item = c.items.find(i => i.id === id);
    if (!item) {
      item = { id, nativeId: update.toolCallId, type: 'mcpToolCall', server: 'Antigravity', tool: update.name || update.title || 'Ferramenta', turnId: turn.id, at: now(), status: 'inProgress' };
      c.items.push(item);
    }
    if (update.kind) item.nativeKind = update.kind;
    if (update.name) item.tool = update.name;
    else if (update.title && !item.tool) item.tool = update.title;
    if (update.rawInput || update.args) item.parameters = update.rawInput || update.args;
    if (update.locations) item.locations = update.locations;

    const kind = item.nativeKind;
    const name = item.tool;
    if (kind === 'execute' || name === 'run_command') {
      item.type = 'commandExecution';
      item.command = clip(item.parameters?.CommandLine || item.parameters?.command || update.title || name);
    } else if (['edit', 'delete', 'move'].includes(kind) || fileTools.has(name)) {
      item.type = 'fileChange';
      item.changes ||= [];
      const input = item.parameters || {};
      const paths = [...(item.locations || []).map(l => l.path), input.Path, input.TargetFile, input.file_path, input.path, input.filePath, input.oldPath, input.newPath];
      for (const file of paths) if (typeof file === 'string' && file.length <= 4096 && !file.includes('\0') && !item.changes.some(change => change.path === file)) item.changes.push({ path: file, diff: '' });
    } else if (['search', 'fetch'].includes(kind) || webTools.has(name)) {
      item.type = 'webSearch';
      item.query = item.parameters?.query || item.parameters?.Url || item.parameters?.url || update.title || name;
    } else if (name === 'call_mcp_tool') {
      item.type = 'mcpToolCall';
      item.server = item.parameters?.ServerName || item.server;
      item.tool = item.parameters?.ToolName || name;
    }

    if (update.content) {
      const output = update.content.map(block => block.type === 'content' && block.content?.type === 'text' ? block.content.text : block.type === 'text' ? block.text : '').filter(Boolean).join('\n');
      if (output) item.aggregatedOutput = clip(output);
      const diffs = update.content.filter(block => block.type === 'diff' && typeof block.path === 'string');
      if (item.type === 'fileChange') for (const block of diffs) {
        const change = item.changes.find(change => change.path === block.path);
        if (change) change.diff = clip(block.newText || '');
        else item.changes.push({ path: block.path, diff: clip(block.newText || '') });
      }
    }
    if (update.rawOutput?.error || update.error) {
      item.error = update.rawOutput?.error || update.error;
      if (antigravityPermissionError(item.error)) {
        item.permissionDenied = true;
        item.refusalKind = antigravityRefusalKind(item.error);
      }
    }
    if (update.status) item.status = ({ pending: 'inProgress', in_progress: 'inProgress', completed: 'completed', failed: 'failed' })[update.status] || 'inProgress';
    if (item.denied || turn.deniedToolCalls?.includes(update.toolCallId)) { item.denied = true; item.permissionDenied = true; item.status = 'declined'; }
    const exitCode = Number.isInteger(update.rawOutput?.exit_code) ? update.rawOutput.exit_code : Number.isInteger(update.rawOutput?.exitCode) ? update.rawOutput.exitCode : null;
    if (exitCode !== null) item.exitCode = exitCode;
    if (item.status === 'completed' && item.exitCode) item.status = 'failed';
    if (['completed', 'failed', 'declined'].includes(item.status) && !item.completedAt) item.completedAt = now();
    observeAction(c, turn, item);
    if (session.guarded && session.guard && ['completed', 'failed'].includes(item.status)) {
      this.#checkAcpGuard(session, update.toolCallId, item);
    }
    this.#refreshDiagnostics(session);
    if (c.items.length > 200) c.items.splice(0, c.items.length - 200);
  }

  #checkAcpGuard(session, toolCallId, item) {
    const turn = session.turn;
    if (!turn || turn.guardViolation || !this.guardDirectory || !session.guard) return;
    const decisions = guardDecisions(this.guardDirectory, session.guard);
    const decision = toolCallId ? decisions.get(toolCallId) : null;
    if (decision === 'ask' || decision === 'allow' || decision === 'force_ask' || (decision === 'deny' && (item.error || item.status === 'failed' || item.status === 'declined'))) return;
    turn.guardViolation = `A proteção só de leitura do agy não confirmou ${item.tool || 'uma ferramenta'}. O pedido foi parado e não será repetido.`;
    session.stopping = true;
    session.rpc.notify('session/cancel', { sessionId: session.conversation.threadId }).catch(() => {});
    this.#finishAcp(session, 'failed', turn.guardViolation);
    session.rpc.close().catch(() => {});
  }

  #acpNotification(session, message) {
    const { conversation: c, turn } = session;
    if (message.params?.sessionId && c.threadId && message.params.sessionId !== c.threadId) {
      throw new Error('O Antigravity respondeu noutra sessão. Nada será reenviado.');
    }
    if (session.phase !== 'prompt' || !turn || !active.has(turn.status)) return;
    this.#touchTurn(session);
    if (message.method === 'session/update') {
      const update = message.params?.update || {};
      if (update.sessionUpdate !== 'agent_thought_chunk') this.#closeAcpThought(session);
      if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') this.#acpMessage(session, update.content.text);
      else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') this.#acpTool(session, update);
      else if (update.sessionUpdate === 'plan' && Array.isArray(update.entries)) {
        turn.plan = taskPlan(update.entries.map((e, i) => ({ id: `plan:${i}`, subject: e.content || e.title || '', status: e.status || 'pending', turnId: turn.id })), turn);
      } else if (update.sessionUpdate === 'agent_thought_chunk' && update.content?.type === 'text') this.#acpThought(session, update.content.text);
    }
    this.changed();
  }

  #acpRequest(session, message) {
    const { rpc, conversation: c, turn } = session;
    const method = message.method;
    if (session.phase !== 'prompt' || !turn || !active.has(turn.status) || session.stopping) {
      rpc.reply(message.id, undefined, { code: -32601, message: 'Sem pedido ativo no HYDRAQ.' }).catch(() => {});
      return;
    }
    if (method !== 'session/request_permission') {
      rpc.reply(message.id, undefined, { code: -32601, message: 'O HYDRAQ não suporta este método ACP no Antigravity; nenhuma ação foi autorizada.' }).catch(() => {});
      return;
    }
    let params = message.params || {};
    if (params.sessionId && params.sessionId !== c.threadId) throw new Error('Pedido Antigravity recebido para outra sessão.');
    const invalid = !Array.isArray(params.options) || !params.options.length || params.options.some(o => typeof o.optionId !== 'string');
    if (invalid) {
      rpc.reply(message.id, { outcome: { outcome: 'cancelled' } }).catch(() => {});
      c.items.push({ id: randomUUID(), turnId: turn.id, type: 'mcpToolCall', tool: method, server: 'Antigravity', status: 'declined', summary: 'Pedido nativo com formato não suportado; cancelado sem autorização.', at: now() });
      this.changed(); return;
    }
    // Keep only one-shot options so an approval applies strictly to the action at hand without mutating global settings.json.
    const oneShot = params.options.filter(option => ['allow_once', 'reject_once'].includes(option.kind));
    if (oneShot.length) params = { ...params, options: oneShot };
    if (params.toolCall?.toolCallId) this.#acpTool(session, { ...params.toolCall, status: 'pending' });
    const id = randomUUID();
    const interaction = { id, method, status: 'pending', at: now() };
    (turn.interactions ||= []).push(interaction);
    this.approvals.set(id, { id, method, conversationId: c.id, nativeId: message.id, session, interaction, params: { ...params, turnId: turn.id } });
    c.status = turn.status = 'waiting';
    this.#touchTurn(session);
    this.changed();
  }

  #applyAcpUsage(c, turn, usage) {
    if (!usage || typeof usage !== 'object') return;
    const input = Number(usage.inputTokens ?? usage.input_tokens);
    const output = Number(usage.outputTokens ?? usage.output_tokens);
    const cacheRead = Number(usage.cachedReadTokens ?? usage.cache_read_tokens ?? 0);
    const thinking = Number(usage.thoughtTokens ?? usage.thinking_tokens ?? 0);
    const total = Number(usage.totalTokens ?? usage.total_tokens ?? (input + output));
    if (![input, output, cacheRead, thinking, total].every(n => Number.isFinite(n) && n >= 0)) return;
    const delta = { input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead, thinking_tokens: thinking, total_tokens: total };
    turn.nativeTurnUsage = delta;
    const prev = c.nativeUsage || ZERO_NATIVE_USAGE;
    const cumulative = {
      input_tokens: prev.input_tokens + input,
      output_tokens: prev.output_tokens + output,
      cache_read_tokens: prev.cache_read_tokens + cacheRead,
      thinking_tokens: prev.thinking_tokens + thinking,
      total_tokens: prev.total_tokens + total,
    };
    turn.nativeUsage = cumulative;
    c.nativeUsage = cumulative;
  }

  #expireApprovals(session) {
    for (const [id, request] of this.approvals) if (request.session === session) {
      request.interaction.status = 'expired';
      this.approvals.delete(id);
    }
  }

  #finishAcp(session, status, error = null) {
    const { conversation: c, turn } = session;
    if (!turn || !active.has(turn.status)) return;
    this.#clearWatchdog(session);
    clearTimeout(session.stopTimer); session.stopTimer = null;
    if (session.rpc && session.publicTail) this.#acpMessage(session, '', true);
    if (session.rpc) this.#closeAcpThought(session, status === 'completed' ? 'completed' : 'interrupted');
    turn.stalled = null;
    turn.status = c.status = status;
    turn.completedAt = now();
    turn.lastEventAt = turn.completedAt;
    if (status === 'completed') turn.delivery = 'confirmed';
    c.error = error ? (session.rpc?.redact(error) || error) : null;
    c.turnId = null; c.updatedAt = now();
    for (const message of c.messages) if (message.turnId === turn.id) message.streaming = false;
    c.messages = c.messages.filter(message => message.turnId !== turn.id || message.role !== 'assistant' || message.text.trim());
    if (status === 'completed') {
      const answer = c.messages.filter(m => m.role === 'assistant' && m.turnId === turn.id).map(m => m.text).join('\n\n');
      if (answer.trim()) {
        turn.finalAnswer = answer;
        const last = c.messages.findLast(m => m.role === 'assistant' && m.turnId === turn.id);
        if (last) last.phase = 'final_answer';
      }
    }
    for (const item of c.items) if (item.turnId === turn.id && item.status === 'inProgress') {
      item.status = item.type === 'reasoning' && status === 'completed' ? 'completed' : 'interrupted';
      observeAction(c, turn, item);
    }
    this.#refreshDiagnostics(session);
    if (status === 'completed' && turn.diagnostics.some(d => d.code === 'empty')) {
      c.status = turn.status = 'failed';
      c.error = antigravityEmptyError(turn.diagnostics);
    }
    if (turn.guardViolation) { c.status = turn.status = 'failed'; c.error = turn.guardViolation; }
    this.#expireApprovals(session);
    this.#releaseGuard(session);
    session.phase = 'idle';
    session.turn = null;
    if (session.stopping && !session.retiring && !session.rpc.ended) {
      session.retiring = true;
      void session.rpc.close().then(() => {
        turn.processClosed = true;
        if (this.session === session) this.session = null;
        this.changed();
      });
    }
    this.changed();
    this.persist().catch(() => {});
  }

  async #runStreamTurn(ctx) {
    const { c, turn, text, settings, model, slug, sandbox, route, guarded, imageDirectory, settingsJson } = ctx;
    const switchingProcess = Boolean(this.session && (
      this.session.transport !== 'stream-json' || this.session.stopping ||
      this.session.cwd !== c.cwd || this.session.conversation !== c || this.session.slug !== slug ||
      this.session.sandbox !== sandbox || this.session.imageDirectory !== imageDirectory ||
      this.session.permissionKey !== JSON.stringify(settings.permissionPolicy) ||
      this.session.settingsJson !== settingsJson || this.session.guarded !== guarded
    ));
    try {
      if (switchingProcess) await this.#retire();
      if (turn.cancelRequested) return { accepted: true, interrupted: true };
      await this.persist();
      if (turn.cancelRequested) return { accepted: true, interrupted: true };
      if (!this.session) this.#startStream(c, slug, imageDirectory, { guarded, settingsJson });
      const session = this.session;
      session.turn = turn;
      session.turnStderr = ''; session.resultError = null;
      if (!session.isInitialized) {
        await Promise.race([
          session.initialized,
          new Promise((_, reject) => setTimeout(() => reject(new Error('o agy não indicou a conversa')), this.initTimeoutMs).unref()),
        ]).catch(error => { this.#kill(session.child); throw error; });
      }
      if (turn.cancelRequested) { this.#releaseGuard(session); return { accepted: true, interrupted: true }; }
      if (guarded) {
        const policy = this.#buildGuardPolicy({ ...ctx, acp: false });
        await openGuard(this.guardDirectory, c.threadId, policy).catch(error => {
          throw new Error(`a proteção só de leitura não ficou ativa (${error.message})`);
        });
        session.guard = c.threadId;
        if (route) { await openRoute(this.routeDirectory, c.threadId, route); session.route = c.threadId; }
      }
      await this.turnQuotas?.begin(this, turn, model);
      if (turn.cancelRequested) { this.#releaseGuard(session); return { accepted: true, interrupted: true }; }
      turn.delivery = 'sending'; turn.lastEventAt = now();
      this.#armWatchdog(session);
      await this.#writePrompt(session, { event: 'user', message: { content: imageText(text.trim(), settings.images) } });
      if (c.status === 'starting') { c.status = 'running'; turn.status = 'running'; }
      this.changed(); return { accepted: true };
    } catch (error) {
      if (turn.cancelRequested && turn.delivery === 'preparing') {
        if (this.session?.conversation === c) this.#releaseGuard(this.session);
        return { accepted: true, interrupted: true };
      }
      if (this.session?.conversation === c) {
        this.#clearWatchdog(this.session);
        this.#releaseGuard(this.session);
      }
      if (active.has(c.status)) {
        c.status = turn.delivery === 'sending' ? 'uncertain' : 'failed';
        turn.status = c.status; turn.completedAt = now(); c.turnId = null;
      }
      if (!c.error) {
        c.error = turn.delivery === 'sending'
          ? `Sem confirmação do agy: ${error.message}. O pedido não foi reenviado.`
          : error.message;
      }
      this.#refreshDiagnostics({ conversation: c, turn });
      this.changed(); await this.persist(); throw error;
    }
  }

  #writePrompt(session, payload) {
    return new Promise((resolve, reject) => {
      const { child } = session;
      if (!child.stdin || child.stdin.destroyed || child.exitCode !== null) {
        reject(new Error(session.initError || session.protocolError || limit(session.stderr) || 'O processo do agy terminou antes de receber o pedido.'));
        return;
      }
      const onClose = () => reject(new Error(session.initError || session.protocolError || limit(session.stderr) || 'O processo do agy fechou durante o envio.'));
      const onError = error => reject(error);
      child.once('close', onClose);
      child.stdin.once('error', onError);
      child.stdin.write(JSON.stringify(payload) + '\n', error => {
        child.off('close', onClose);
        child.stdin.off('error', onError);
        error ? reject(error) : resolve();
      });
    });
  }

  #startStream(c, slug, imageDirectory, { guarded = false, settingsJson = null } = {}) {
    // `--mode plan` has no effect while slash commands are disabled; Planear is enforced by the guard instead.
    // Guarded turns confine commands via bwrap inside the PreToolUse hook, so `--sandbox` is omitted to avoid nested userns.
    const args = [
      ...this.prefixArgs,
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--disable-slash-commands',
      '--model', slug,
      ...(guarded ? [] : ['--sandbox']),
      ...(settingsJson ? ['--settings', settingsJson] : []),
    ];
    if (c.sandbox === 'accept-edits') args.push('--mode', 'accept-edits');
    if (c.threadId) args.push('--conversation', c.threadId);
    if (imageDirectory) args.push('--add-dir', imageDirectory);
    const child = spawn(this.executable, args, { cwd: c.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    const session = {
      transport: 'stream-json', cwd: c.cwd, child, conversation: c, slug, sandbox: c.sandbox, guarded, settingsJson,
      imageDirectory, permissionKey: JSON.stringify(c.turns.at(-1)?.permissionPolicy),
      turn: null, buffer: '', stderr: '', turnStderr: '', resultError: null,
      decoder: new StringDecoder('utf8'), stderrDecoder: new StringDecoder('utf8'),
      retiring: false, stopping: false, settled: false, isInitialized: false, initError: null,
      silenceTimer: null, stallTimer: null, stopTimer: null, guard: null, route: null,
    };
    session.closed = new Promise(resolve => session.resolveClosed = resolve);
    session.initialized = new Promise((resolve, reject) => { session.resolveInitialized = resolve; session.rejectInitialized = reject; });
    session.initialized.catch(() => {});
    this.session = session;
    child.stdin.on('error', () => {});
    child.stdout.on('data', data => {
      session.buffer += session.decoder.write(data);
      if (session.buffer.length > 8_000_000) { session.protocolError = 'Evento do agy demasiado grande.'; this.#kill(child); return; }
      let newline;
      while ((newline = session.buffer.indexOf('\n')) >= 0) {
        const line = session.buffer.slice(0, newline).trim(); session.buffer = session.buffer.slice(newline + 1);
        if (!line) continue;
        try { this.#event(session, JSON.parse(line)); }
        catch (error) { session.protocolError = error.message; this.#kill(child); break; }
      }
    });
    child.stderr.on('data', data => {
      const text = session.stderrDecoder.write(data);
      session.stderr = limit(session.stderr + text);
      if (session.turn && !session.retiring) {
        session.turnStderr = limit((session.turnStderr || '') + text);
        if (active.has(session.turn.status)) this.#touchTurn(session);
        this.#refreshDiagnostics(session);
      }
    });
    child.once('error', error => { session.protocolError = `Não foi possível executar o agy: ${error.message}`; });
    child.once('close', (code, signal) => {
      const stderrTail = session.stderrDecoder.end();
      session.stderr = limit(session.stderr + stderrTail);
      session.turnStderr = limit((session.turnStderr || '') + stderrTail);
      if (stderrTail && !session.retiring) this.#refreshDiagnostics(session);
      const tail = (session.buffer + session.decoder.end()).trim();
      session.buffer = '';
      if (tail && !session.protocolError) {
        for (const raw of tail.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          try { this.#event(session, JSON.parse(line)); }
          catch (error) { session.protocolError = error.message; break; }
        }
      }
      session.rejectInitialized(new Error(session.initError || session.protocolError || limit(session.stderr) || 'o agy terminou antes de indicar a conversa'));
      this.#clearWatchdog(session);
      this.#releaseGuard(session);
      if (session.turn && active.has(session.turn.status)) {
        const violation = session.turn.guardViolation;
        const status = violation ? 'failed' : session.stopping ? 'interrupted' : (session.initError ? 'failed' : 'uncertain');
        session.turn.status = status; session.turn.completedAt = now(); c.status = status; c.turnId = null;
        c.error = violation || (session.stopping ? null : (session.initError || session.protocolError || limit(session.turnStderr) || `O agy terminou (${signal || code}) sem confirmar o resultado. O pedido não foi reenviado.`));
        for (const message of c.messages) if (message.turnId === session.turn.id) message.streaming = false;
        this.#refreshDiagnostics(session); this.changed();
      }
      if (session.turn) { session.turn.processClosed = true; session.turn.processExit = { code, signal }; this.changed(); }
      clearTimeout(session.stopTimer); session.stopTimer = null;
      if (this.session === session) this.session = null;
      session.resolveClosed();
    });
  }

  #attachTranscript(session, threadId) {
    // Only what agy writes from now on belongs to this process's requests; earlier steps are not read again.
    if (this.brainDirectory && /^[\w-]{1,100}$/.test(threadId) && !session.transcript) {
      const file = path.join(this.brainDirectory, threadId, '.system_generated', 'logs', 'transcript_full.jsonl');
      let offset = 0; try { offset = statSync(file).size; } catch {}
      session.transcript = { file, offset, chain: Promise.resolve() };
      session.thoughts = new Map();
    }
  }

  #hasActiveWork(c, turn) {
    if (!turn) return false;
    if (c.status === 'waiting' || [...this.approvals.values()].some(r => r.conversationId === c.id)) return true;
    return c.items.some(i => i.turnId === turn.id && i.status === 'inProgress' && i.type !== 'reasoning');
  }

  #clearWatchdog(session) {
    if (!session) return;
    clearTimeout(session.silenceTimer); session.silenceTimer = null;
    clearTimeout(session.stallTimer); session.stallTimer = null;
  }

  #touchTurn(session) {
    const turn = session?.turn;
    if (!turn || !active.has(turn.status)) return;
    turn.lastEventAt = now();
    if (turn.stalled) {
      turn.stalled = null;
      this.#refreshDiagnostics(session);
    }
    this.#armWatchdog(session);
  }

  #armWatchdog(session) {
    this.#clearWatchdog(session);
    const { conversation: c, turn } = session;
    if (!turn || !active.has(turn.status)) return;
    if (this.silenceWarningMs > 0) {
      session.silenceTimer = setTimeout(() => {
        session.silenceTimer = null;
        if (!active.has(turn.status) || session.turn !== turn) return;
        if (this.#hasActiveWork(c, turn)) { this.#armWatchdog(session); return; }
        turn.stalled = { since: now(), lastEventAt: turn.lastEventAt, message: 'O Antigravity está sem enviar eventos de progresso (sem ferramentas ativas nem aprovações pendentes). Podes aguardar ou usar Parar.' };
        this.#refreshDiagnostics(session);
        this.changed();
      }, this.silenceWarningMs);
      session.silenceTimer.unref?.();
    }
    if (this.stallTimeoutMs > 0) {
      session.stallTimer = setTimeout(() => {
        session.stallTimer = null;
        if (!active.has(turn.status) || session.turn !== turn) return;
        if (this.#hasActiveWork(c, turn)) { this.#armWatchdog(session); return; }
        const message = 'O Antigravity deixou de enviar eventos de progresso. O processo foi encerrado e o pedido ficou incerto, sem reenvio automático.';
        if (session.transport === 'acp') {
          this.#finishAcp(session, 'uncertain', message);
          session.retiring = true;
          session.rpc.close().catch(() => {});
          if (this.session === session) this.session = null;
        } else {
          turn.stalled = null;
          turn.status = c.status = 'uncertain'; turn.completedAt = now(); c.turnId = null;
          c.error = message;
          for (const m of c.messages) if (m.turnId === turn.id) m.streaming = false;
          this.#refreshDiagnostics(session);
          this.#releaseGuard(session);
          this.#kill(session.child, 'SIGTERM');
          session.stopTimer = setTimeout(() => this.#kill(session.child, 'SIGKILL'), 3000);
          session.stopTimer.unref?.();
          this.changed();
          this.persist().catch(() => {});
        }
      }, this.stallTimeoutMs);
      session.stallTimer.unref?.();
    }
  }

  /**
   * A model step with thinking tokens. Without public text it is the time the model took before acting, as agy
   * measured it; with text, writing is part of that time, so none is claimed. The summary comes from the transcript.
   */
  #reasoning(session, step, hasText) {
    const c = session.conversation, turn = session.turn, id = `${turn.id}:${step.step_index}:reasoning`;
    if (c.items.some(i => i.id === id)) return false;
    const seconds = Number(step.duration_seconds), timed = !hasText && Number.isFinite(seconds) && seconds >= 0;
    const item = {
      id, turnId: turn.id, type: 'reasoning', summary: session.thoughts?.get(step.step_index) || '',
      summarySource: 'antigravity-transcript', status: 'completed', thinkingTokens: step.usage.thinking_tokens,
      at: timed ? new Date(Date.now() - seconds * 1000).toISOString() : now(),
      ...(timed ? { completedAt: now(), durationMs: Math.round(seconds * 1000) } : {}),
    };
    session.thoughts?.delete(step.step_index);
    c.items.push(item); if (c.items.length > 200) c.items.shift();
    this.#readThoughts(session, 250);
    return true;
  }

  #readThoughts(session, delay) {
    const transcript = session.transcript;
    if (!transcript) return;
    setTimeout(() => { transcript.chain = transcript.chain.then(() => this.#applyThoughts(session)).catch(() => {}); }, delay).unref?.();
  }

  /** Reads only complete lines added since the last read; nothing in the transcript is changed. */
  async #applyThoughts(session) {
    const transcript = session.transcript, c = session.conversation;
    let handle;
    try { handle = await open(transcript.file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW); } catch { return; }
    try {
      const { size } = await handle.stat();
      if (size < transcript.offset) transcript.offset = 0;
      let skip = false;
      if (size - transcript.offset > TRANSCRIPT_READ) { transcript.offset = size - TRANSCRIPT_READ; skip = true; }
      const length = size - transcript.offset;
      if (!length) return;
      const buffer = Buffer.alloc(length), { bytesRead } = await handle.read(buffer, 0, length, transcript.offset);
      const end = buffer.subarray(0, bytesRead).lastIndexOf(10);
      if (end < 0) return;
      transcript.offset += end + 1;
      const lines = buffer.subarray(0, end + 1).toString('utf8').split('\n').slice(skip ? 1 : 0);
      let changed = false;
      for (const line of lines) {
        let entry; try { entry = JSON.parse(line); } catch { continue; }
        if (entry?.type !== 'PLANNER_RESPONSE' || !Number.isInteger(entry.step_index) || typeof entry.thinking !== 'string' || !entry.thinking.trim()) continue;
        const text = entry.thinking.trim().slice(0, THOUGHT_SIZE);
        const item = c.items.findLast(i => i.type === 'reasoning' && i.id === `${i.turnId}:${entry.step_index}:reasoning`);
        if (item) { if (item.summary !== text) { item.summary = text; changed = true; } }
        else { session.thoughts.set(entry.step_index, text); if (session.thoughts.size > 50) session.thoughts.delete(session.thoughts.keys().next().value); }
      }
      if (changed) this.changed();
    } finally { await handle.close(); }
  }

  #event(session, event) {
    const c = session.conversation, turn = session.turn;
    if (event.event === 'init') {
      if (!event.conversation_id || (c.threadId && c.threadId !== event.conversation_id)) throw new Error('O agy não retomou a conversa esperada. Nenhum pedido será reenviado.');
      if (event.init?.model && event.init.model !== session.slug) throw new Error('O agy indicou um modelo diferente do solicitado.');
      c.threadId = event.conversation_id;
      session.isInitialized = true;
      this.#attachTranscript(session, c.threadId);
      if (event.init?.permission_mode) c.permissionMode = event.init.permission_mode;
      session.resolveInitialized();
      this.changed(); return;
    }
    // CLI 1.5.20+ emits result: ERROR before init when --conversation ID does not exist.
    if (event.event === 'result' && !session.isInitialized) {
      const raw = nativeErrorText(event.result?.error) || 'O agy recusou iniciar a conversa.';
      session.initError = isNotFoundError(raw) ? formatNotFoundError(raw) : raw;
      session.rejectInitialized(new Error(session.initError));
      return;
    }
    if (!turn || !active.has(turn.status)) return;
    this.#touchTurn(session);
    if (event.event === 'step_update') {
      const step = event.step_update;
      if (!step || !Number.isInteger(step.step_index) || step.step_index < 0 || (step.conversation_id && step.conversation_id !== c.threadId)) throw new Error('Atualização do agy inválida ou para uma conversa diferente.');
      const id = `${turn.id}:${step.step_index}`;
      if (step.step_type === 'agent_response') {
        let message = c.messages.find(m => m.id === id);
        const thought = step.state === 'DONE' && step.usage?.thinking_tokens > 0 && this.#reasoning(session, step, Boolean(message || step.text_delta));
        if (!message && !step.text_delta) { if (thought) this.changed(); return; }
        if (!message) { message = { id, role: 'assistant', text: '', at: now(), turnId: turn.id, requestId: turn.requestId, model: c.model, effort: c.effort, phase: 'commentary', ...(turn.internal ? { internal: turn.internal } : {}) }; c.messages.push(message); }
        message.text += step.text_delta || ''; message.streaming = step.state !== 'DONE';
      } else if (step.step_type === 'tool' || step.step_type === 'subagent' || step.subagent_info) {
        let item = c.items.find(i => i.id === id);
        if (!item) { item = { id, turnId: turn.id, at: now(), type: 'nativeTool' }; c.items.push(item); if (c.items.length > 200) c.items.shift(); }
        classifyToolStep(step, item);
        // agy sends the same step again and again: its end is the first time HYDRAQ saw it finished, kept once.
        if (['completed', 'failed'].includes(item.status) && !item.completedAt) item.completedAt = now();
        // agy measures each tool itself; the first finished report is kept.
        if (['completed', 'failed'].includes(item.status) && item.durationMs === undefined && Number.isFinite(step.duration_seconds) && step.duration_seconds >= 0) item.durationMs = Math.round(step.duration_seconds * 1000);
        observeAction(c, turn, item);
        if (session.guard && !['ACTIVE', 'PENDING', 'WAITING'].includes(step.state)) this.#checkGuard(session, step, item);
        this.#refreshDiagnostics(session);
      }
      this.changed();
    } else if (event.event === 'result') {
      this.#clearWatchdog(session);
      clearTimeout(session.stopTimer); session.stopTimer = null;
      const result = event.result || {};
      if ((!c.threadId || result.conversation_id !== c.threadId) && !(result.status === 'ERROR' && !result.conversation_id)) throw new Error('Resultado sem confirmação da conversa nativa.');
      if ((result.response !== undefined && typeof result.response !== 'string') || (result.status === 'SUCCESS' && typeof result.response !== 'string')) throw new Error('Resposta nativa inválida; conclusão não confirmada.');
      const nativeInterrupted = session.stopping && result.status === 'ERROR' && result.error === 'interrupted';
      turn.nativeStopConfirmed = ['SUCCESS', 'CANCELED', 'INTERRUPTED'].includes(result.status) || nativeInterrupted;
      const status = nativeInterrupted ? 'interrupted' : { SUCCESS: 'completed', ERROR: 'failed', CANCELED: 'interrupted', INTERRUPTED: 'interrupted', INVALID: 'failed' }[result.status] || 'uncertain';
      turn.stalled = null;
      c.status = status; turn.status = status; turn.completedAt = now(); c.turnId = null; c.updatedAt = now();
      session.resultError = nativeInterrupted ? null : result.error;
      c.error = nativeInterrupted ? null : nativeErrorText(result.error) || (['completed', 'interrupted'].includes(status) ? null : 'O CLI terminou sem confirmar a conclusão.');
      for (const message of c.messages) if (message.turnId === turn.id) message.streaming = false;
      c.messages = c.messages.filter(message => message.turnId !== turn.id || message.role !== 'assistant' || message.text.trim());
      if (result.response) {
        turn.finalAnswer = result.response;
        const turnMessages = c.messages.filter(m => m.turnId === turn.id && m.role === 'assistant');
        const last = turnMessages.at(-1);
        const combined = turnMessages.map(m => m.text.trim()).filter(Boolean).join('\n\n');
        const trimmed = result.response.trim();
        if (last && (last.text.trim() === trimmed || (turnMessages.length > 1 && combined === trimmed))) {
          last.phase = 'final_answer';
        } else {
          c.messages.push({ id: `${turn.id}:final`, role: 'assistant', text: result.response, at: now(), turnId: turn.id, requestId: turn.requestId, model: c.model, effort: c.effort, phase: 'final_answer', ...(turn.internal ? { internal: turn.internal } : {}) });
        }
      }
      // Native counters are cumulative over the session; compute turn delta separately without Codex cache conversion.
      const usage = result.usage;
      if (usage && ['input_tokens', 'output_tokens', 'cache_read_tokens', 'thinking_tokens'].every(k => Number.isFinite(usage[k]) && usage[k] >= 0)) {
        const normalized = { ...usage, total_tokens: Number.isFinite(usage.total_tokens) && usage.total_tokens >= 0 ? usage.total_tokens : usage.input_tokens + usage.output_tokens };
        turn.nativeUsage = normalized;
        turn.nativeTurnUsage = nativeTurnUsage(normalized, turn.nativeUsageBaseline);
        c.nativeUsage = normalized;
      }
      this.#refreshDiagnostics(session);
      // agy may write the last summaries just after the result.
      if (c.items.some(i => i.turnId === turn.id && i.type === 'reasoning')) { this.#readThoughts(session, 250); this.#readThoughts(session, 2000); }
      if (status === 'completed' && turn.diagnostics.some(d => d.code === 'empty')) { c.status = turn.status = 'failed'; c.error = antigravityEmptyError(turn.diagnostics); }
      if (turn.guardViolation) { c.status = turn.status = 'failed'; c.error = turn.guardViolation; }
      this.#releaseGuard(session);
      if (session.stopping) {
        // The redirect queue needs both the native result and the close receipt.
        session.child.stdin.end();
        session.stopTimer = setTimeout(() => this.#kill(session.child, 'SIGKILL'), 3000);
        session.stopTimer.unref?.();
      } else {
        session.turn = null;
      }
      this.changed();
    }
  }

  #kill(child, signal = 'SIGTERM') { if (!child?.pid) return; try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; } }

  // Every tool of a read-only turn must have passed the hook: one it never saw, or one it refused that still ran, stops the turn.
  #checkGuard(session, step, item) {
    const turn = session.turn; if (turn.guardViolation) return;
    const decision = guardDecisions(this.guardDirectory, session.guard).get(step.step_index);
    // 'allow' comes only from the principal's rule, for a command it has confined.
    if (decision === 'ask' || decision === 'allow' || decision === 'force_ask' || (decision === 'deny' && item.error)) return;
    turn.guardViolation = `A proteção só de leitura do agy não confirmou ${item.tool || 'uma ferramenta'}. O pedido foi parado e não será repetido.`;
    session.stopping = true; this.#kill(session.child, 'SIGINT');
    session.stopTimer = setTimeout(() => this.#kill(session.child, 'SIGKILL'), 3000);
    session.stopTimer.unref?.();
  }

  #releaseGuard(session) {
    if (!session) return;
    if (session.guard) { closeGuard(this.guardDirectory, session.guard); session.guard = null; }
    if (session.route) { closeRoute(this.routeDirectory, session.route); session.route = null; }
  }

  async #retire() {
    const session = this.session; if (!session) return;
    if (this.session === session) this.session = null;
    session.retiring = true;
    this.#clearWatchdog(session);
    clearTimeout(session.stopTimer); session.stopTimer = null;
    this.#releaseGuard(session);
    if (session.transport === 'acp') {
      this.#expireApprovals(session);
      await session.rpc.close().catch(() => {});
      return;
    }
    session.child.stdin.end();
    const timer = setTimeout(() => this.#kill(session.child), 1000);
    const force = setTimeout(() => this.#kill(session.child, 'SIGKILL'), 2500);
    await session.closed; clearTimeout(timer); clearTimeout(force);
  }

  /** Ends HYDRAQ's own agy process for this conversation so the original client can continue it. */
  async releaseSession(id) {
    const c = this.conversation(id);
    if (this.submitting || active.has(c.status)) throw new Error('Aguarda a conclusão da tarefa antes de mudar de interface.');
    if (this.session?.conversation === c) await this.#retire();
  }

  async interrupt(id) {
    const c = this.conversation(id), session = this.session;
    const turn = c.turns.at(-1);
    if (active.has(c.status) && (turn?.delivery === 'preparing' || (session?.transport === 'acp' && session.turn === turn && session.phase === 'preparing'))) {
      turn.cancelRequested = true;
      turn.status = c.status = 'interrupted'; turn.completedAt = now(); c.turnId = null;
      if (session?.conversation === c) {
        session.stopping = true;
        this.#clearWatchdog(session);
        this.#releaseGuard(session);
        if (session.transport === 'acp') {
          this.#expireApprovals(session);
          session.retiring = true;
          await session.rpc.close().catch(() => {});
          if (this.session === session) this.session = null;
        } else {
          this.#kill(session.child, 'SIGINT');
          session.stopTimer = setTimeout(() => this.#kill(session.child, 'SIGKILL'), 3000);
          session.stopTimer.unref?.();
        }
      }
      this.changed(); await this.persist(); return { requested: true };
    }
    if (!active.has(c.status) || session?.conversation !== c) throw new Error('Não há uma tarefa do Antigravity ativa.');
    if (session.stopping) return { requested: true };
    session.stopping = true;
    this.#clearWatchdog(session);
    if (session.transport === 'acp') {
      for (const [key, request] of [...this.approvals]) if (request.session === session && !request.resolving) {
        this.approvals.delete(key); request.interaction.status = 'cancelled';
        await session.rpc.reply(request.nativeId, { outcome: { outcome: 'cancelled' } }).catch(() => {});
      }
      if (session.phase !== 'prompt') {
        this.#finishAcp(session, 'interrupted');
        session.retiring = true;
        await session.rpc.close().catch(() => {});
        if (this.session === session) this.session = null;
        return { requested: true };
      }
      try { await session.rpc.notify('session/cancel', { sessionId: c.threadId }); }
      catch {
        this.#finishAcp(session, 'uncertain', 'A paragem do Antigravity não ficou confirmada. Nada foi reenviado.');
        session.retiring = true;
        await session.rpc.close().catch(() => {});
        if (this.session === session) this.session = null;
      }
      if (active.has(c.status)) {
        session.stopTimer = setTimeout(() => {
          if (session.turn && active.has(session.turn.status)) session.turn.forcedStop = true;
          session.rpc.fail('O Antigravity não confirmou a paragem. Revê o resultado antes de continuar.');
        }, 8000);
        session.stopTimer.unref?.();
      }
      return { requested: true };
    }
    this.#kill(session.child, 'SIGINT');
    session.stopTimer = setTimeout(() => { if (session.turn && active.has(session.turn.status)) session.turn.forcedStop = true; this.#kill(session.child, 'SIGKILL'); }, 3000);
    session.stopTimer.unref?.();
    return { requested: true };
  }

  async respond(id, body = {}) {
    const request = this.approvals.get(String(id));
    if (!request || request.resolving) throw new Error('Este pedido de autorização do Antigravity já foi resolvido ou deixou de estar ativo.');
    const { session, nativeId, interaction, params, method } = request;
    if (session !== this.session || !session.turn || !active.has(session.turn.status) || params.turnId !== session.turn.id) {
      throw new Error('Este pedido pertence a um turno do Antigravity que já terminou.');
    }
    let result;
    let rejected = false;
    if (body.decision === 'cancel') {
      result = { outcome: { outcome: 'cancelled' } };
      rejected = true;
    } else if (method === 'session/request_permission') {
      const option = params.options.find(o => o.optionId === body.optionId);
      if (!option) throw new Error('Escolhe uma das autorizações anunciadas pelo Antigravity.');
      result = { outcome: { outcome: 'selected', optionId: option.optionId } };
      rejected = Boolean(option.kind?.startsWith('reject'));
    } else {
      throw new Error('Pedido de autorização não suportado no Antigravity.');
    }
    request.resolving = true; interaction.status = 'responding';
    try { await this.persist(); } catch (error) { request.resolving = false; interaction.status = 'pending'; throw error; }
    // Consume once before the write; an ambiguous response is never replayed.
    this.approvals.delete(request.id);
    if (session.stopping || !session.turn || !active.has(session.turn.status) || params.turnId !== session.turn.id) {
      result = { outcome: { outcome: 'cancelled' } };
    }
    try {
      await session.rpc.reply(nativeId, result);
      interaction.status = 'answered';
      interaction.outcome = result.outcome;
      if (rejected) {
        const denied = session.turn.deniedToolCalls ||= [];
        if (params.toolCall?.toolCallId && !denied.includes(params.toolCall.toolCallId)) denied.push(params.toolCall.toolCallId);
        const item = session.conversation.items.find(i => i.nativeId === params.toolCall?.toolCallId && i.turnId === session.turn.id);
        if (item) { item.denied = true; item.permissionDenied = true; item.refusalKind = 'approval-unavailable'; item.status = 'declined'; observeAction(session.conversation, session.turn, item); }
      }
      if (![...this.approvals.values()].some(r => r.session === session) && session.conversation.status === 'waiting') {
        session.conversation.status = session.turn.status = 'running';
      }
      this.#touchTurn(session);
      this.changed();
      if (body.decision === 'cancel' && active.has(session.conversation.status)) await this.interrupt(session.conversation.id);
      return { sent: true };
    } catch {
      interaction.status = 'uncertain';
      this.#finishAcp(session, 'uncertain', 'A resposta ao Antigravity não ficou confirmada. Nada foi reenviado.');
      session.retiring = true;
      await session.rpc.close().catch(() => {});
      if (this.session === session) this.session = null;
      throw new Error('Sem confirmação da resposta ao Antigravity.');
    }
  }

  async steer() { throw new Error('O Antigravity não suporta orientar um turno ativo. Aguarda o resultado ou usa Parar.'); }

  reopen() { this.closing = false; }

  async close() {
    this.closing = true;
    await stopCatalogQueries(this);
    if (this.catalogProcess) this.#kill(this.catalogProcess);
    if (this.session) await this.#retire();
    clearTimeout(this.changeTimer); clearTimeout(this.saveTimer); await this.persist();
  }
}
