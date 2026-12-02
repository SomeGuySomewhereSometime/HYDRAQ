import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2);
const emit = obj => process.stdout.write(JSON.stringify(obj) + '\n');
const storeFile = id => path.join(process.cwd(), `.fake-acp-session-${id}.json`);
const logArgs = () => {
  if (process.env.FAKE_AGY_ARGS_LOG) appendFileSync(process.env.FAKE_AGY_ARGS_LOG, JSON.stringify(args) + '\n');
};
logArgs();

if (args[0] === 'models') {
  console.log('\r⠋ Fetching available models...\r\x1b[32mgemini-4-hydrogen-low\x1b[0m\tGemini 4 Hydrogen (Low)\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\nclaude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)');
  process.exit(0);
}

function runHook(sessionId, callId, toolName, toolArgs) {
  if (!process.env.FAKE_AGY_HOOKS) return null;
  let hooks;
  try { hooks = JSON.parse(readFileSync(process.env.FAKE_AGY_HOOKS, 'utf8')); } catch { return null; }
  for (const spec of Object.values(hooks)) for (const group of spec.PreToolUse || []) for (const hook of group.hooks || []) {
    const run = spawnSync('sh', ['-c', hook.command], {
      input: JSON.stringify({ conversationId: sessionId, stepIdx: 1, toolCall: { id: callId, name: toolName, args: toolArgs }, artifactDirectoryPath: '/fake-agy/brain/' + sessionId }),
      encoding: 'utf8',
    });
    let answer; try { answer = JSON.parse(run.stdout); } catch {}
    if (run.status !== 0 || !answer?.decision) return { decision: 'deny', reason: 'hook failed' };
    return answer;
  }
  return null;
}

if (args[0] === 'acp') {
  if (process.env.FAKE_ACP_FAIL_INIT === '1') {
    process.stderr.write('acp unsupported in this fake binary\n');
    process.exit(2);
  }
  const rl = createInterface({ input: process.stdin });
  let nextReqId = 100;
  const pendingReplies = new Map();
  const state = { sessionId: null, model: 'gemini-4-hydrogen', effort: 'low', mode: 'default', promptCancel: null };

  const configOptions = () => {
    const opts = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: state.model, options: [
        { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
        { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
        { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
      ] },
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: state.mode, options: [
        { value: 'default', name: 'Default' },
        { value: 'accept-edits', name: 'Accept edits' },
        { value: 'plan', name: 'Plan' },
      ] },
    ];
    if (state.model !== 'gemini-pro-orchestrator-neon') {
      opts.splice(1, 0, { id: 'thought_level', name: 'Thinking Level', category: 'thought_level', type: 'select', currentValue: state.effort, options: [
        { value: 'low', name: 'Low' }, { value: 'high', name: 'High' },
      ] });
    }
    return opts;
  };

  const askPermission = (sessionId, toolCall, includePersistent = true) => new Promise(resolve => {
    const id = nextReqId++;
    pendingReplies.set(id, resolve);
    const options = [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      ...(includePersistent ? [{ optionId: 'always', name: 'Always allow', kind: 'allow_always' }] : []),
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ];
    emit({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId, toolCall, options } });
  });

  rl.on('line', async line => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (!msg.method && msg.id !== undefined) {
      const resolve = pendingReplies.get(msg.id);
      if (resolve) { pendingReplies.delete(msg.id); resolve(msg.result); }
      return;
    }
    const reply = (result, error) => emit({ jsonrpc: '2.0', id: msg.id, ...(error ? { error } : { result }) });
    const notify = (method, params) => emit({ jsonrpc: '2.0', method, params });

    if (msg.method === 'initialize') {
      reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { resume: {}, load: {}, close: {} } }, agentInfo: { name: 'Fake Antigravity ACP', version: '1.5.22' } });
      return;
    }
    if (msg.method === 'session/new') {
      const id = 'acp-' + process.pid + '-' + Date.now();
      state.sessionId = id;
      writeFileSync(storeFile(id), JSON.stringify({ count: 0, memory: [] }));
      reply({ sessionId: id, configOptions: configOptions() });
      return;
    }
    if (msg.method === 'session/resume' || msg.method === 'session/load') {
      const sid = msg.params?.sessionId;
      if (process.env.FAKE_ACP_FAIL_RESUME === 'compat') {
        reply(undefined, { code: -32000, message: 'ACP cannot resume legacy session format' });
        return;
      }
      if (msg.method === 'session/resume' && process.env.FAKE_ACP_NO_RESUME_METHOD === '1') {
        reply(undefined, { code: -32601, message: 'method not found: session/resume' });
        return;
      }
      if (!sid || !existsSync(storeFile(sid))) {
        reply(undefined, { code: -32002, message: `Session not found: ${sid}` });
        return;
      }
      state.sessionId = sid;
      reply({ sessionId: sid, configOptions: configOptions() });
      return;
    }
    if (msg.method === 'session/set_config_option') {
      const { configId, value } = msg.params || {};
      if (configId === 'model') {
        if (process.env.FAKE_ACP_MISSING_MODEL === value) {
          reply(undefined, { code: -32602, message: `Model not available: ${value}` });
          return;
        }
        state.model = value;
      } else if (configId === 'thought_level') state.effort = value;
      else if (configId === 'mode') state.mode = value;
      reply({ configOptions: configOptions() });
      return;
    }
    if (msg.method === 'session/cancel') {
      if (state.promptCancel) state.promptCancel();
      return;
    }
    if (msg.method === 'session/prompt') {
      const sid = msg.params?.sessionId;
      const text = (msg.params?.prompt || []).filter(p => p.type === 'text').map(p => p.text).join('\n');
      const data = existsSync(storeFile(sid)) ? JSON.parse(readFileSync(storeFile(sid), 'utf8')) : { count: 0, memory: [] };
      data.count++;
      data.memory.push(text);
      writeFileSync(storeFile(sid), JSON.stringify(data));

      if (text === 'acp-silent-stall') {
        state.promptCancel = () => reply({ stopReason: 'cancelled' });
        return;
      }
      if (text === 'acp-active-tool-hold') {
        notify('session/update', { sessionId: sid, update: { sessionUpdate: 'tool_call', toolCallId: 'call_long', name: 'run_command', kind: 'execute', title: 'sleep 10', status: 'in_progress', rawInput: { CommandLine: 'sleep 10' } } });
        state.promptCancel = () => reply({ stopReason: 'cancelled' });
        return;
      }
      if (text === 'acp-two-approvals') {
        let cancelled = false;
        state.promptCancel = () => { cancelled = true; reply({ stopReason: 'cancelled' }); };
        const outcomes = [];
        for (const [idx, cmd] of ['touch one.txt', 'touch two.txt'].entries()) {
          if (cancelled) return;
          const callId = `call_${idx + 1}`;
          const hook = runHook(sid, callId, 'run_command', { CommandLine: cmd });
          const tc = { sessionUpdate: 'tool_call', toolCallId: callId, name: 'run_command', kind: 'execute', title: cmd, status: 'pending', rawInput: { CommandLine: cmd } };
          notify('session/update', { sessionId: sid, update: tc });
          if (hook?.decision === 'deny') {
            notify('session/update', { sessionId: sid, update: { ...tc, sessionUpdate: 'tool_call_update', status: 'failed', rawOutput: { error: hook.reason } } });
            outcomes.push(`${cmd}:hook-denied`);
            continue;
          }
          const ans = await askPermission(sid, tc, true);
          if (cancelled) return;
          if (ans?.outcome?.outcome === 'selected' && ans.outcome.optionId === 'allow') {
            notify('session/update', { sessionId: sid, update: { ...tc, sessionUpdate: 'tool_call_update', status: 'completed', rawOutput: { exit_code: 0, output: 'ok' }, content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] } });
            outcomes.push(`${cmd}:allowed`);
          } else {
            notify('session/update', { sessionId: sid, update: { ...tc, sessionUpdate: 'tool_call_update', status: 'failed', rawOutput: { error: 'user denied permission' } } });
            outcomes.push(`${cmd}:denied`);
          }
        }
        if (cancelled) return;
        notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: outcomes.join(' | ') } } });
        reply({ stopReason: 'end_turn', usage: { inputTokens: 50, outputTokens: 15, cachedReadTokens: 10, thoughtTokens: 5, totalTokens: 65 } });
        return;
      }
      if (text === 'acp-guarded-tools') {
        const calls = [
          ['run_command', 'execute', { CommandLine: 'cat a.txt' }],
          ['write_file', 'edit', { Path: path.join(process.cwd(), 'x.txt') }],
        ];
        const outcomes = [];
        for (const [idx, [name, kind, params]] of calls.entries()) {
          const callId = `guard_${idx + 1}`;
          const hook = runHook(sid, callId, name, params);
          const tc = { sessionUpdate: 'tool_call', toolCallId: callId, name, kind, title: name, status: 'in_progress', rawInput: params };
          notify('session/update', { sessionId: sid, update: tc });
          if (hook?.decision === 'deny') {
            notify('session/update', { sessionId: sid, update: { ...tc, sessionUpdate: 'tool_call_update', status: 'failed', rawOutput: { error: `tool call denied by pre-tool hook: ${hook.reason}` } } });
            outcomes.push(`${name}:denied`);
          } else {
            notify('session/update', { sessionId: sid, update: { ...tc, sessionUpdate: 'tool_call_update', status: 'completed', rawOutput: { exit_code: 0, output: 'ok' }, content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] } });
            outcomes.push(`${name}:ok`);
          }
        }
        notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: outcomes.join(' ') } } });
        reply({ stopReason: 'end_turn', usage: { inputTokens: 40, outputTokens: 10, cachedReadTokens: 0, thoughtTokens: 0, totalTokens: 50 } });
        return;
      }
      if (text === 'acp-drop-midturn') {
        notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'parcial...' } } });
        setTimeout(() => process.exit(1), 20);
        return;
      }
      notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Pensamento ACP.' } } });
      notify('session/update', { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `ACP #${data.count} ${state.model}/${state.effort} ${state.mode} (prev:${data.memory.length - 1})` } } });
      reply({ stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 30, thoughtTokens: 5, totalTokens: 120 } });
    }
  });
  // Keep alive until stdin ends
} else {
  // Stream-JSON headless mode sharing the exact same session store on disk!
  const convId = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : 'hl-' + process.pid + '-' + Date.now();
  const isResume = args.includes('--conversation');
  if (isResume && !existsSync(storeFile(convId))) {
    emit({ event: 'result', result: { conversation_id: convId, status: 'ERROR', response: '', error: `conversation "${convId}" not found` } });
    process.stderr.write(`error: conversation "${convId}" not found\n`);
    process.exit(1);
  }
  if (!existsSync(storeFile(convId))) writeFileSync(storeFile(convId), JSON.stringify({ count: 0, memory: [] }));
  const model = args[args.indexOf('--model') + 1];
  let processSettings = null;
  if (args.includes('--settings')) processSettings = JSON.parse(args[args.indexOf('--settings') + 1]);
  emit({ event: 'init', conversation_id: convId, init: { model, cwd: process.cwd(), permission_mode: processSettings?.toolPermission || 'request-review' } });
  createInterface({ input: process.stdin }).on('line', line => {
    const input = JSON.parse(line);
    const text = input.message.content;
    const data = JSON.parse(readFileSync(storeFile(convId), 'utf8'));
    data.count++;
    data.memory.push(text);
    writeFileSync(storeFile(convId), JSON.stringify(data));
    if (text === 'stream-silent-stall') return;
    if (text === 'stream-active-tool-hold') {
      emit({ event: 'step_update', step_update: { conversation_id: convId, step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'sleep 10' } } } });
      return;
    }
    emit({ event: 'result', result: { conversation_id: convId, status: 'SUCCESS', response: `STREAM #${data.count} ${model} (prev:${data.memory.length - 1})`, usage: { input_tokens: data.count * 80, output_tokens: data.count * 10, cache_read_tokens: 0, thinking_tokens: 0, total_tokens: data.count * 90 } } });
  });
}
