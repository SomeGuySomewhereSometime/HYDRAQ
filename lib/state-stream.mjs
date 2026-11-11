const publishIntervalMs = 100;

function encode(state) {
  const { conversations = [], ...fields } = state;
  return {
    stateInstance: state.stateInstance,
    stateRevision: state.stateRevision,
    fields: new Map(Object.entries(fields).filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, JSON.stringify(value)])),
    conversations: new Map(conversations.map(conversation => [conversation.id, JSON.stringify(conversation)])),
  };
}

function encodeObject(entries) {
  return '{' + [...entries].map(([key, value]) => JSON.stringify(key) + ':' + value).join(',') + '}';
}

function frame(event, data) {
  return `event: ${event}\ndata: ${data}\n\n`;
}

function full(snapshot) {
  snapshot.full ??= frame('state', encodeObject([
    ...snapshot.fields,
    ['conversations', '[' + [...snapshot.conversations.values()].join(',') + ']'],
  ]));
  return snapshot.full;
}

function delta(previous, next) {
  const fields = [...next.fields].filter(([key, value]) => key !== 'stateRevision' && previous.fields.get(key) !== value);
  const removed = [...previous.fields.keys()].filter(key => !next.fields.has(key));
  const changes = [...next.conversations].filter(([id, value]) => previous.conversations.get(id) !== value);
  const before = [...previous.conversations.keys()];
  const order = [...next.conversations.keys()];
  const reordered = before.length !== order.length || order.some((id, index) => id !== before[index]);
  if (!fields.length && !removed.length && !changes.length && !reordered) return null;

  return frame('state-delta', encodeObject([
    ['stateInstance', JSON.stringify(next.stateInstance)],
    ['baseRevision', JSON.stringify(previous.stateRevision)],
    ['stateRevision', JSON.stringify(next.stateRevision)],
    ['fields', encodeObject(fields)],
    ['removed', JSON.stringify(removed)],
    ['conversations', '[' + changes.map(([, value]) => value).join(',') + ']'],
    ...(reordered ? [['order', JSON.stringify(order)]] : []),
  ]));
}

export function createStateStream(hydraq) {
  const clients = new Set();
  let timer, pending, latest;

  function send(client, data) {
    client.blocked = !client.response.write(data);
  }

  function deliver(client, patches = new Map()) {
    if (client.blocked || client.last === latest || client.response.writableEnded || client.response.destroyed) return;
    const { last } = client;
    let data;
    if (client.incremental && last && last.stateInstance === latest.stateInstance &&
        Number.isSafeInteger(last.stateRevision) && latest.stateRevision > last.stateRevision) {
      if (!patches.has(last)) patches.set(last, delta(last, latest));
      data = patches.get(last);
    } else data = full(latest);
    // A no-op leaves the client's base revision intact.
    if (data === null) return;
    client.last = latest;
    send(client, data);
  }

  function publish() {
    timer = undefined;
    latest = encode(pending ?? hydraq.snapshot());
    pending = undefined;
    const patches = new Map();
    for (const client of clients) deliver(client, patches);
  }

  function update(state) {
    if (!clients.size) return;
    pending = state;
    timer ??= setTimeout(publish, publishIntervalMs);
  }

  function open(response, incremental) {
    latest ??= encode(hydraq.snapshot());
    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const client = { response, incremental, blocked: false, last: null };
    clients.add(client);
    const drain = () => { client.blocked = false; deliver(client); };
    const heartbeat = setInterval(() => {
      if (!client.blocked && !response.writableEnded && !response.destroyed) send(client, ': keepalive\n\n');
    }, 20_000);
    heartbeat.unref();
    const cleanup = () => {
      clients.delete(client);
      clearInterval(heartbeat);
      response.off('drain', drain);
      if (!clients.size) {
        clearTimeout(timer);
        timer = pending = latest = undefined;
      }
    };
    response.on('drain', drain);
    response.once('close', cleanup);
    response.once('finish', cleanup);
    response.once('error', cleanup);
    deliver(client);
  }

  function close() {
    for (const { response } of clients) response.end();
  }

  return { update, open, close };
}
