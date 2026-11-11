import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { chromium } from '/home/sauron/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { Providers } from '../lib/providers.mjs';
import { OpinionClient } from '../test/fixtures/opinion-client.mjs';
import { createHttpServer } from '../lib/http.mjs';

const root = await mkdtemp('/tmp/hydraq-multi-stream-');
const roles = ['codex', 'claude', 'antigravity'];
const clients = Object.fromEntries([...roles, 'cursor', 'opencode'].map(provider =>
  [provider, new OpinionClient(provider, path.join(root, provider), { behavior: 'hold' })]));
const hub = new Providers({ dataDir: path.join(root, 'hub'), defaultCwd: root, clients, git: async () => [] });
let browser, server;
try {
  await hub.load();
  const settings = { cwd: root, model: 'test', effort: 'low', sandbox: 'read-only' };
  const archived = await clients.codex.create(settings);
  archived.messages.push({ role: 'assistant', at: archived.createdAt, text: 'x'.repeat(10_600_000) });
  const conversation = await clients.codex.create(settings);
  const { dual } = await hub.startDual(conversation.id, {
    participants: roles.slice(1).map(provider => ({ provider, model: 'test', effort: 'low' })),
    multiVersion: 2,
  });
  server = createHttpServer({ hydraq: hub, publicDir: path.resolve('public') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({
    executablePath: process.env.HYDRAQ_TEST_CHROMIUM || '/usr/bin/google-chrome', headless: true,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  const errors = [];
  let streams = 0, navigations = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname === '/api/events' && url.searchParams.get('delta') === '1' && response.ok()) streams++;
  });
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  await page.addInitScript(id => localStorage.setItem('hydraq.conversation', id), conversation.id);
  const streamReady = page.waitForResponse(response => new URL(response.url()).pathname === '/api/events');
  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  await streamReady;
  const stage = page.locator('.dual-stage').last();
  const waitForReplies = async round => {
    for (const role of roles) await stage.getByText(`Final ${round} ${role}`, { exact: true }).waitFor();
  };
  const finish = round => {
    for (const [role, client] of Object.entries(clients)) {
      const log = client.logs.at(-1);
      if (log) client.finish(client.conversation(log.id), `Final ${round} ${role}`);
    }
  };
  const send = text => hub.sendDual(dual.id, { text, requestId: randomUUID(), target: 'all', multiVersion: 2 });

  await send('Round via incremental stream');
  await stage.locator('[data-live="true"]').first().waitFor();
  finish(1);
  await waitForReplies(1);
  assert.equal(streams, 1, 'live updates did not reconnect');

  await send('Round with connection loss');
  await page.getByText('Round with connection loss', { exact: true }).waitFor();
  const recovered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/events');
  server.closeStreams();
  finish(2);
  await recovered;
  await waitForReplies(2);
  assert.equal(streams, 2);
  assert.equal(navigations, 1);
  for (const role of roles) assert.equal(clients[role].logs.length, 2, role + ' received each request once');
  assert.deepEqual(errors, []);
  console.log('Multi: three answers via SSE patches, three after reconnect, no reload or repeated request.');
} finally {
  await browser?.close();
  server?.closeStreams();
  if (server) await new Promise(resolve => server.close(resolve));
  await hub.close();
  await rm(root, { recursive: true, force: true });
}
