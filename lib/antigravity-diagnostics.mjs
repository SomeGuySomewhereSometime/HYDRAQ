import {stripVTControlCharacters} from 'node:util';
import {redact} from './context-text.mjs';

export function nativeErrorText(error) {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return '';
  const code = error.type || error.code || error.status;
  return [code, typeof error.message === 'string' ? error.message : ''].filter(Boolean).join(': ') || JSON.stringify(error);
}

const permission = /soft[- ]denied|denied by pre-tool hook|permission check failed|(?:permission|approval|autoriza\w*|aprova\w*)[^\n]{0,100}(?:denied|refused|unavailable|required|not available|indispon[ií]vel|recusad[ao]|necess[aá]ri[ao])|(?:denied|refused|recusad[ao])[^\n]{0,80}(?:permission|approval|autoriza\w*|aprova\w*)/i;
const approvalPending = /headless mode cannot prompt|auto-denied|soft[- ]denied|approval unavailable|aprova[çc][aã]o indispon[ií]vel|\bAPPROVAL_REQUIRED\b|permission check failed[^\n]*user denied permission/i;
const policyRefusal = /denied by pre-tool hook|pre-tool hook|\bHYDRAQ:\s/i;
const quota = /(?:quota|usage limit|rate limit|limite de utiliza[çc][aã]o)[^\n]{0,100}(?:exhausted|exceeded|reached|esgotad[ao]|atingid[ao]|ultrapassad[ao])|(?:exhausted|exceeded|esgotad[ao]|atingid[ao])[^\n]{0,80}(?:quota|usage limit|rate limit)/i;
const quotaCode = /\b(?:QUOTA_EXCEEDED|QUOTA_EXHAUSTED|USAGE_LIMIT_EXCEEDED|RATE_LIMIT_EXCEEDED|RATE_LIMITED)\b/i;
export const antigravityPermissionError = error => Boolean(error && (/\b(?:PERMISSION_DENIED|APPROVAL_REQUIRED|TOOL_APPROVAL_DENIED)\b/i.test(nativeErrorText(error)) || permission.test(nativeErrorText(error)) || policyRefusal.test(nativeErrorText(error))));
export function antigravityRefusalKind(error) {
  const text = nativeErrorText(error);
  if (!text) return null;
  if (policyRefusal.test(text)) return 'policy-denied';
  if (approvalPending.test(text)) return 'approval-unavailable';
  if (antigravityPermissionError(text)) return 'policy-denied';
  return null;
}
const evidence = value => {
  const text = redact(stripVTControlCharacters(String(value || ''))).trim();
  return text.length > 1200 ? text.slice(0, 1200) + '\n[Diagnóstico abreviado.]' : text;
};

/** Only native errors, stderr and observed refusals are evidence. Assistant prose, token counts,
 * a 429 on its own or RESOURCE_EXHAUSTED alone do not prove that the subscription quota ran out. */
export function antigravityDiagnostics({error, stderr = '', declined = 0, tools = [], refusalKinds = [], empty = false, stalled = null, transportNote = null} = {}) {
  const diagnostics = [], native = nativeErrorText(error);
  const lines = stripVTControlCharacters(String(stderr)).split(/\r?\n/);
  const quotaLine = lines.find(line => quotaCode.test(line) || quota.test(line));
  if (quotaCode.test(native) || quota.test(native) || quotaLine) diagnostics.push({
    code: 'quota', label: 'Quota ou limite', source: quotaCode.test(native) || quota.test(native) ? 'native-error' : 'stderr',
    message: 'O Antigravity indicou um limite de utilização. Um eventual prazo comunicado pelo cliente aparece nos detalhes.',
    detail: evidence(quotaCode.test(native) || quota.test(native) ? native : quotaLine),
  });
  const permissionLine = lines.find(line => antigravityPermissionError(line));
  if (declined > 0 || antigravityPermissionError(error) || permissionLine) {
    const kinds = new Set(refusalKinds.filter(Boolean));
    for (const candidate of [error, permissionLine]) { const k = antigravityRefusalKind(candidate); if (k) kinds.add(k); }
    const kind = kinds.has('approval-unavailable') && kinds.has('policy-denied') ? 'mixed'
      : kinds.has('approval-unavailable') ? 'approval-unavailable'
      : kinds.has('policy-denied') ? 'policy-denied' : null;
    const label = kind === 'approval-unavailable' ? 'Aprovação indisponível em headless'
      : kind === 'policy-denied' ? 'Ferramenta recusada pela política'
      : 'Ferramenta recusada';
    const message = kind === 'approval-unavailable'
      ? (declined > 0 ? `${declined} ação(ões) exigiram aprovação interativa, indisponível em modo headless, por falta de autorização. Essas ações não foram executadas; a resposta pode estar limitada.`
        : 'Uma ação exigiu aprovação interativa, indisponível em modo headless, por falta de autorização. A resposta pode estar limitada.')
      : kind === 'policy-denied'
        ? (declined > 0 ? `${declined} ferramenta(s) recusada(s) pela política ativa por falta de autorização. Essas ações não foram executadas; a resposta pode estar limitada.`
          : 'O Antigravity recusou uma ferramenta pela política ativa por falta de autorização. A resposta pode estar limitada.')
        : (declined > 0 ? `${declined} ferramenta(s) recusada(s) por falta de autorização. Essas ações não foram executadas; a resposta pode estar limitada.`
          : 'O Antigravity comunicou uma recusa de ferramenta por falta de autorização. A resposta pode estar limitada.');
    diagnostics.push({
      code: 'permission', label, ...(kind ? { kind } : {}), source: declined > 0 ? 'tool-result' : permissionLine ? 'stderr' : 'native-error',
      message,
      detail: evidence(tools.length ? [...new Set(tools)].slice(0, 5).join('\n') + (declined > 5 ? '\n[Mostrar as ações para consultar as restantes recusas.]' : '') : declined > 0 ? `Recusas registadas nos factos do pedido: ${declined}.` : permissionLine || native),
    });
  }
  if (transportNote) diagnostics.push({
    code: 'acp-fallback', label: 'Continuidade preservada em headless', source: 'transport',
    message: transportNote.message || 'O ACP não pôde retomar esta sessão; a conversa continuou em stream-json com o mesmo ID nativo.',
    ...(transportNote.detail ? { detail: evidence(transportNote.detail) } : {}),
  });
  if (stalled) diagnostics.push({
    code: 'no-progress', label: 'Sem eventos de progresso', source: 'watchdog',
    message: stalled.message || 'O Antigravity está sem enviar eventos de progresso. Podes aguardar ou usar Parar.',
    ...(stalled.detail ? { detail: evidence(stalled.detail) } : {}),
  });
  if (empty) diagnostics.push({code: 'empty', label: 'Sem resposta', source: 'native-result', message: 'O Antigravity terminou sem uma resposta de texto. Não foi recebido um resultado para este pedido.'});
  return diagnostics;
}

export function antigravityEmptyError(diagnostics = []) {
  const refusal = diagnostics.find(d => d.code === 'permission'), limit = diagnostics.find(d => d.code === 'quota');
  return ['O Antigravity terminou sem uma resposta.', limit?.message, refusal?.message].filter(Boolean).join(' ');
}

export function antigravityOpinionDiagnostics(job) {
  if (job.provider !== 'antigravity') return job.diagnostics || [];
  // Old review records retain facts even when the native stderr was never stored.
  const derived = antigravityDiagnostics({error: job.error, declined: job.facts?.declined || 0,
    tools: (job.facts?.commands || []).filter(c => c.status === 'declined').map(c => c.command),
    empty: ['completed','failed'].includes(job.status) && !job.text?.trim()});
  const result = new Map((job.diagnostics || []).map(d => [d.code, d]));
  for (const diagnostic of derived) if (!result.has(diagnostic.code)) result.set(diagnostic.code, diagnostic);
  return [...result.values()];
}
