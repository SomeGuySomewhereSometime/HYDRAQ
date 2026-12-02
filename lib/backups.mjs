import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { redact } from './context-text.mjs';
import { processIdentity, sameProcess } from './process-owner.mjs';

export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
const VERSION = 1;
const FORMAT = 'hydraq-local-backup';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MEMORY = /^project-memory\/([a-f0-9-]{36})\.json$/;
const ARCHIVE = /^opinions\/archive\/(batches|cycles|merges)\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+\.json)$/;
const RECEIPT = /^opinions\/archive\/receipts\/(batches|cycles|merges|jobs|returns)\/[a-f0-9]{64}\.json$/;
const CLIENTS = ['codex', 'antigravity', 'claude', 'cursor', 'opencode'];
const COLLABORATORS = ['principal', 'executor', 'reviewer'];
const histories = new Set([
  'state.json', ...CLIENTS.slice(1).map(id => id + '/state.json'),
  ...COLLABORATORS.map(id => 'collaboration/' + id + '/state.json'),
]);
const files = [...histories, 'projects.json', 'provider-settings.json',
  'dual/state.json', 'collaboration/state.json', 'claudex/state.json', 'opinions/state.json'];
const fixed = new Set(files);
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const obj = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const allowed = name => fixed.has(name) || UUID.test(MEMORY.exec(name)?.[1] || '') || ARCHIVE.test(name) || RECEIPT.test(name);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const rev = value => Number.isSafeInteger(value) && value >= 0;
const absent = error => { if (error.code === 'ENOENT') return null; throw error; };
const credential = /^(?:password|passphrase|authorization|cookie|setcookie|apikey|authtoken|authkey|bearertoken|accesstoken|refreshtoken|sessiontoken|clientsecret|privatekey|token|secret|credentials)$/i;
const redactText = value => redact(value).replace(/\bAIza[\w-]{35}\b/g, '[segredo ocultado]');
const redactValue = value => {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (obj(value)) return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !credential.test(key.replace(/[_-]/g, '')))
    .map(([key, entry]) => [key, redactValue(entry)]));
  return value;
};

function validateData(name, value) {
  const invalid = () => { throw fail('Ficheiro de cópia inválido: ' + name); };
  if (!obj(value)) invalid();
  if (RECEIPT.test(name)) {
    if (!['batches','cycles','merges'].includes(value.kind) || !/^[a-zA-Z0-9_-]+$/.test(value.groupId||'') || !/^[a-zA-Z0-9_-]+\.json$/.test(value.name||'')) invalid();
    return;
  }
  if (ARCHIVE.test(name)) {
    const [,kind,groupId]=ARCHIVE.exec(name);
    if(value.version!==VERSION || value.kind!==kind || value.groupId!==groupId || !obj(value.record)) invalid();
    return;
  }
  if (name === 'dual/state.json') {
    if (![1, 2].includes(value.version) || !Array.isArray(value.records) ||
        value.records.some(record => !obj(record) || !Array.isArray(record.rounds))) invalid();
    return;
  }
  if (value.version !== VERSION) invalid();
  if (name === 'projects.json') {
    if (!rev(value.revision) || !Array.isArray(value.projects) || !obj(value.groups) ||
        value.projects.some(project => !UUID.test(project?.id) || typeof project.name !== 'string' ||
          typeof project.root !== 'string' || !path.isAbsolute(project.root) || typeof project.archived !== 'boolean')) invalid();
  } else if (name === 'provider-settings.json') {
    if (!rev(value.revision) || !obj(value.providers) ||
        Object.entries(value.providers).some(([id, enabled]) => !CLIENTS.includes(id) || typeof enabled !== 'boolean')) invalid();
  } else if (MEMORY.test(name)) {
    if (value.projectId !== MEMORY.exec(name)[1] || !rev(value.revision) || !Array.isArray(value.versions) ||
        [value, ...value.versions].some(entry => typeof entry?.text !== 'string' || !rev(entry.revision) ||
          !Array.isArray(entry.sources))) invalid();
  } else {
    if (!Array.isArray(value.conversations)) invalid();
    for (const conversation of value.conversations) {
      if (!obj(conversation) || typeof conversation.id !== 'string') invalid();
      if (histories.has(name) && (typeof conversation.updatedAt !== 'string' ||
          !Array.isArray(conversation.messages))) invalid();
      if (name === 'opinions/state.json' && (!Array.isArray(conversation.jobs) || typeof conversation.prompt!=='string')) invalid();
      if (name === 'claudex/state.json' && (!obj(conversation.members) || !Array.isArray(conversation.messages) ||
          !Array.isArray(conversation.candidates) || !Array.isArray(conversation.dispatches))) invalid();
      if (name === 'collaboration/state.json' && (!Array.isArray(conversation.cycles) || !Array.isArray(conversation.jobs) ||
          !obj(conversation.principal) || !obj(conversation.executor))) invalid();
    }
  }
}

function validateBackup(value) {
  if (!obj(value) || value.format !== FORMAT || value.version !== VERSION || !UUID.test(value.id) ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) || !obj(value.files) ||
      Object.keys(value.files).length > 1024 || bytes(value) > MAX_BACKUP_BYTES) throw fail('Formato ou tamanho da cópia inválido.');
  for (const [name, data] of Object.entries(value.files)) {
    if (!allowed(name)) throw fail('A cópia contém um ficheiro fora do âmbito permitido.');
    validateData(name, data);
  }
  return value;
}

const fingerprints = entries => Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))
  .map(([name, data]) => [name, hash(data)]));
const previewSummary = backup => ({
  id: backup.id, createdAt: backup.createdAt, bytes: bytes(backup),
  conversations: Object.entries(backup.files).filter(([name]) => histories.has(name))
    .reduce((total, [, data]) => total + data.conversations.length, 0),
  projects: backup.files['projects.json']?.projects.length || 0,
  memories: Object.keys(backup.files).filter(name => MEMORY.test(name)).length,
  collaborations: backup.files['collaboration/state.json']?.conversations.length || 0,
  hydra: backup.files['claudex/state.json']?.conversations.length || 0,
  multi: backup.files['dual/state.json']?.records.length || 0,
});

async function ensureDirectory(directory, create = false) {
  const absolute=path.resolve(directory), parent=path.dirname(absolute);
  if(parent!==absolute)await ensureDirectory(parent,create);
  let info;
  try{info=await lstat(absolute);}catch(error){if(error.code!=='ENOENT'||!create)throw error;await mkdir(absolute,{mode:0o700});info=await lstat(absolute);}
  if (!info.isDirectory() || info.isSymbolicLink()) throw fail('Pasta de cópias ou dados inválida.', 409);
}

async function readJson(file, limit = MAX_BACKUP_BYTES) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw fail('Ficheiro de cópia ou dados inválido.', 409);
    const raw = await handle.readFile({ encoding: 'utf8' });
    if (Buffer.byteLength(raw) > limit) throw fail('O ficheiro ultrapassou o limite de leitura.', 413);
    return JSON.parse(raw);
  } finally {
    await handle.close();
  }
}

async function atomicJson(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(absent);
  }
}

export class HydraqBackups {
  constructor(dataDir, { hub } = {}) {
    this.dataDir = dataDir;
    this.directory = path.join(dataDir, 'backups');
    this.journal = path.join(this.directory, 'pending.json');
    this.hub = hub;
    this.queue = Promise.resolve();
  }

  serial(work) {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }

  assertIdle() {
    if (this.hub?.closing || this.hub?.workScopes().length || this.hub?.providerWork?.size ||
        this.hub?.providerTransitions?.size || this.hub?.proposalTasks?.size ||
        Object.values(this.hub?.clients || {}).some(client => client.connection === 'connecting')) {
      throw fail('Aguarda pelo fim do trabalho antes de gerir cópias de segurança.', 409);
    }
  }

  async flush() {
    this.assertIdle();
    const hub = this.hub;
    if (!hub) return;
    if (hub.loadErrors?.size || hub.projects.error || hub.providerSettings.error ||
        hub.claudex.error || hub.collaboration.error || hub.dual.error || hub.opinions?.error) {
      throw fail('Há dados locais que o HYDRAQ não conseguiu carregar. Os originais foram preservados.', 409);
    }
    await Promise.all([hub.projects.queue, hub.providerSettingsQueue, ...hub.context.queues.values(),
      hub.claudex.queue, hub.collaboration.queue, hub.dual.queue, hub.opinions?.queue]);
    this.assertIdle();
    await Promise.all([...Object.values(hub.clients), ...Object.values(hub.collaboration.clients)].map(client => client.persist()));
    if (hub.opinions?.loaded) await hub.opinions.serial(() => hub.opinions.persist());
    if (hub.collaboration.ownsLock) await hub.collaboration.serial(() => hub.collaboration.persist());
    this.assertIdle();
  }

  async readCurrent() {
    await ensureDirectory(this.dataDir, true);
    const entries = {};
    const memories = await ensureDirectory(path.join(this.dataDir, 'project-memory'))
      .then(() => readdir(path.join(this.dataDir, 'project-memory'))).catch(absent);
    const names = files.concat((memories || []).map(name => 'project-memory/' + name).filter(allowed).sort());
    const walkArchive=async (relative,depth=0)=>{
      const directory=path.join(this.dataDir,relative);
      const children=await ensureDirectory(directory).then(()=>readdir(directory,{withFileTypes:true})).catch(absent);
      for(const child of children||[]){
        const name=relative+'/'+child.name;
        if(child.isSymbolicLink())throw fail('Pasta de cópias ou dados inválida.',409);
        if(child.isDirectory()&&depth<3)await walkArchive(name,depth+1);
        else if(allowed(name)){names.push(name);if(names.length>1024)throw fail('Há demasiados ficheiros para uma cópia.',413);}
      }
    };
    await walkArchive('opinions/archive');
    names.sort();
    if (names.length > 1024) throw fail('Há demasiados ficheiros para uma cópia.', 413);
    let total = 0;
    for (const name of names) {
      const file = path.join(this.dataDir, name);
      const data = await ensureDirectory(path.dirname(file)).then(() => readJson(file, MAX_BACKUP_BYTES - total)).catch(absent);
      if (data === null) continue;
      validateData(name, data);
      total += bytes(data);
      if (total > MAX_BACKUP_BYTES) throw fail('O histórico ultrapassa o limite de uma cópia.', 413);
      entries[name] = data;
    }
    return entries;
  }

  async stableCurrent() {
    await this.flush();
    const first = await this.readCurrent();
    const second = await this.readCurrent();
    this.assertIdle();
    if (hash(fingerprints(first)) !== hash(fingerprints(second))) {
      throw fail('Os dados mudaram durante a leitura. Tenta novamente.', 409);
    }
    return second;
  }

  async writeBackup(entries, id = randomUUID(), createdAt = new Date().toISOString()) {
    const backup = validateBackup({ format: FORMAT, version: VERSION, id, createdAt, files: entries });
    await ensureDirectory(this.directory, true);
    await atomicJson(path.join(this.directory, id + '.json'), backup);
    return previewSummary(backup);
  }

  create() {
    return this.serial(async () => this.writeBackup(await this.stableCurrent()));
  }

  async export(id) {
    if (!UUID.test(id)) throw fail('Identificador de cópia inválido.');
    await ensureDirectory(this.directory).catch(absent);
    const backup = await readJson(path.join(this.directory, id + '.json')).catch(absent);
    if (!backup) throw fail('Cópia de segurança indisponível.', 404);
    if (backup.id !== id) throw fail('Identificador da cópia incompatível.');
    return validateBackup(backup);
  }

  async exportDownload(id) { const backup=await this.export(id);return {...backup,files:redactValue(backup.files)}; }

  async readJournal() {
    const exists = await ensureDirectory(this.directory).then(() => true).catch(absent);
    if (!exists) return null;
    const pending = await readJson(this.journal, 1024 * 1024).catch(absent);
    if (!pending) return null;
    if (!UUID.test(pending.id) || !UUID.test(pending.safetyId) || !['pending', 'applying', 'completed', 'aborted'].includes(pending.phase) ||
        !obj(pending.expected) || !obj(pending.target) || [pending.expected, pending.target].some(record =>
          Object.entries(record).some(([name, digest]) => !allowed(name) || !/^[a-f0-9]{64}$/.test(digest)))) {
      throw fail('Registo de recuperação inválido.', 409);
    }
    return pending;
  }

  async list() {
    await ensureDirectory(this.dataDir, true);
    await ensureDirectory(this.directory, true);
    const backups = [];
    const unavailable = [];
    for (const name of await readdir(this.directory)) {
      const id = name.slice(0, -5);
      if (!name.endsWith('.json') || !UUID.test(id)) continue;
      try { backups.push(previewSummary(await this.export(id))); }
      catch { unavailable.push(id); }
    }
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const journal = await this.readJournal();
    return { backups, unavailable, recovery: journal ? { id: journal.id, phase: journal.phase, safetyId: journal.safetyId } : null };
  }

  async resolve({ id, backup } = {}) {
    if (typeof id === 'string' && backup === undefined) return this.export(id);
    if (id === undefined && backup !== undefined) {
      validateBackup(backup);
      return validateBackup({ format: FORMAT, version: VERSION, id: backup.id, createdAt: backup.createdAt, files: redactValue(backup.files) });
    }
    throw fail('Escolhe uma cópia local ou um ficheiro exportado.');
  }

  async inspect(input) {
    const backup = await this.resolve(input);
    const expected = fingerprints(await this.stableCurrent());
    const target = fingerprints(backup.files);
    return { backup, expected, target, confirmation: hash([backup.id, expected, target]) };
  }

  preview(input) {
    return this.serial(async () => {
      const { backup, expected, target, confirmation } = await this.inspect(input);
      return { ...previewSummary(backup), confirmation,
        replacing: Object.keys(expected).filter(name => name in target && expected[name] !== target[name]).length,
        removing: Object.keys(expected).filter(name => !(name in target)).length,
        adding: Object.keys(target).filter(name => !(name in expected)).length };
    });
  }

  restore(input) {
    return this.serial(async () => {
      this.assertIdle();
      const previous = await this.readJournal();
      if (previous?.phase === 'applying') throw fail('Há uma recuperação por concluir.', 409);
      if (input?.cancel === true) {
        if (previous?.phase === 'pending') await unlink(this.journal);
        return { cancelled: true };
      }
      if (previous?.phase === 'pending') throw fail('Cancela primeiro a recuperação já agendada.', 409);
      const { backup, expected, target, confirmation } = await this.inspect(input);
      if (input?.confirmation !== confirmation) throw fail('A cópia ou os dados mudaram. Faz uma nova pré-visualização.', 409);
      let id = backup.id;
      if (input.backup !== undefined) {
        id = randomUUID();
        await this.writeBackup(backup.files, id, backup.createdAt);
      }
      this.assertIdle();
      const journal = { id, phase: 'pending', expected, target, safetyId: randomUUID(),
        ...(this.hub ? { owner: processIdentity() } : {}) };
      await ensureDirectory(this.directory, true);
      await atomicJson(this.journal, journal);
      return { scheduled: true, id };
    });
  }

  async applyPending() {
    const journal = await this.readJournal();
    if (!journal || !['pending', 'applying'].includes(journal.phase)) return null;
    if (journal.owner && sameProcess(journal.owner.pid, journal.owner)) {
      throw fail('A instância que agendou a recuperação continua aberta.', 409);
    }
    for (const subdir of ['collaboration', 'claudex', 'opinions']) {
      const ownerFile = path.join(this.dataDir, subdir, 'owner.json');
      const owner = await ensureDirectory(path.dirname(ownerFile)).then(() => readJson(ownerFile, 1000)).catch(absent);
      if (owner && sameProcess(owner.pid, owner.identity)) throw fail('Outra instância ainda mantém o histórico aberto.', 409);
    }
    const backup = await this.export(journal.id);
    if (hash(fingerprints(backup.files)) !== hash(journal.target)) throw fail('A cópia agendada foi alterada.', 409);
    const current = await this.readCurrent();
    const actual = fingerprints(current);
    if (journal.phase === 'pending') {
      if (hash(actual) !== hash(journal.expected)) {
        await atomicJson(this.journal, { ...journal, phase: 'aborted' });
        return { aborted: true };
      }
      await this.writeBackup(current, journal.safetyId);
      journal.phase = 'applying';
      await atomicJson(this.journal, journal);
    }
    const names = new Set([...Object.keys(journal.expected), ...Object.keys(journal.target), ...Object.keys(actual)]);
    for (const name of names) {
      if (actual[name] !== journal.expected[name] && actual[name] !== journal.target[name]) {
        throw fail('Os dados mudaram durante a recuperação. A cópia anterior foi conservada.', 409);
      }
    }
    for (const name of names) {
      if (actual[name] === journal.target[name]) continue;
      const file = path.join(this.dataDir, name);
      await ensureDirectory(path.dirname(file), true);
      if (name in backup.files) await atomicJson(file, backup.files[name]);
      else await unlink(file).catch(absent);
    }
    await atomicJson(this.journal, { ...journal, phase: 'completed' });
    return { restored: true, safetyId: journal.safetyId };
  }
}
