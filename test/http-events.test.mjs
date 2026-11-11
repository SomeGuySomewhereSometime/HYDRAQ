import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHttpServer } from '../lib/http.mjs';
import { createStateStream } from '../lib/state-stream.mjs';

function frame(chunk) {
  const match = /^event: (.+)\ndata: (.+)\n\n$/.exec(chunk);
  assert.ok(match, 'SSE event framing');
  return { event: match[1], data: JSON.parse(match[2]) };
}

test('SSE publishes only changed conversations and preserves full frames for existing clients', async t => {
  const archive = { id: 'archive', text: 'x'.repeat(128_000) };
  const a = { id: 'a', status: 'idle' };
  const state = { stateInstance: 'instance', stateRevision: 1, conversations: [archive, a], notice: 'pending' };
  const hub = Object.assign(new EventEmitter(), { snapshot: () => state });
  const server = createHttpServer({ hydraq: hub, publicDir: process.cwd() + '/public' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeStreams(); server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const bootstrap = await (await fetch(base + '/api/bootstrap', { headers: { 'x-hydraq-bootstrap': '1' } })).json();

  async function connect(query = '') {
    const response = await fetch(base + '/api/events' + query, {
      headers: { 'x-hydraq-token': bootstrap.token }, signal: AbortSignal.timeout(30_000),
    });
    assert.equal(response.status, 200);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    return {
      async read() {
        while (!buffer.includes('\n\n')) {
          const { value, done } = await reader.read();
          assert.equal(done, false);
          buffer += value;
        }
        const end = buffer.indexOf('\n\n') + 2;
        const event = frame(buffer.slice(0, end));
        buffer = buffer.slice(end);
        return event;
      },
      cancel: () => reader.cancel(),
    };
  }
  const incremental = await connect('?delta=1');
  const legacy = await connect();
  assert.deepEqual(await incremental.read(), { event: 'state', data: state });
  assert.deepEqual(await legacy.read(), { event: 'state', data: state });

  const b = { id: 'b', status: 'running' };
  hub.emit('state', { ...state, stateRevision: 2, conversations: [b, archive, a] });
  const final = { ...state, stateRevision: 3, conversations: [b, archive], notice: undefined };
  hub.emit('state', final);
  assert.deepEqual(await incremental.read(), { event: 'state-delta', data: {
    stateInstance: 'instance', baseRevision: 1, stateRevision: 3, fields: {}, removed: ['notice'],
    order: ['b', 'archive'], conversations: [b],
  } });
  assert.deepEqual(await legacy.read(), { event: 'state', data: JSON.parse(JSON.stringify(final)) });
  await incremental.cancel();
  await legacy.cancel();
});

test('a slow connection resumes from its own revision and receives the three final answers', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  class Response extends EventEmitter {
    frames = [];
    writable = false;
    writeHead() {}
    write(data) { this.frames.push(data); return this.writable; }
    end() { this.emit('finish'); }
  }
  const initial = {
    stateInstance: 'instance', stateRevision: 1,
    conversations: [{ id: 'archive', text: 'x'.repeat(10_600_000) }],
  };
  const stream = createStateStream({ snapshot: () => initial });
  const slow = new Response();
  const fast = new Response();
  fast.writable = true;
  stream.open(slow, true);
  stream.open(fast, true);
  const answers = ['codex', 'claude', 'antigravity'].map(id => ({ id, text: 'Final ' + id }));
  for (const [index] of answers.entries()) {
    stream.update({ ...initial, stateRevision: index + 2, conversations: [initial.conversations[0], ...answers.slice(0, index + 1)] });
    t.mock.timers.tick(100);
  }
  t.mock.timers.tick(20_000);
  assert.equal(slow.frames.length, 1, 'no queued updates or heartbeat while the socket is full');
  assert.equal(frame(fast.frames[3]).data.stateRevision, 4);
  slow.writable = true;
  slow.emit('drain');
  assert.equal(slow.frames.length, 2);
  assert.deepEqual(frame(slow.frames[1]), { event: 'state-delta', data: {
    stateInstance: 'instance', baseRevision: 1, stateRevision: 4, fields: {}, removed: [],
    order: ['archive', 'codex', 'claude', 'antigravity'], conversations: answers,
  } });
  stream.close();
  t.mock.timers.tick(20_000);
  assert.equal(slow.frames.length, 2);
});
