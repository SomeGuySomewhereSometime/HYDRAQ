// The operation intent travels with the text; returning to an old steer draft never
// converts it into a new model request. Model settings are kept separately by client.
export const draftKey = (conversation, projectId) => conversation ? `chat:${conversation.group || conversation.id}` : `new:${projectId || 'loose'}`;
// Keep the v1 blob as a read-only migration baseline. Per-entry values shadow it,
// including tombstones for legacy keys, so an older tab cannot resurrect a deletion.
export class PersistentDraftMap extends Map {
  constructor(key, storage) {
    super();
    this.key = key;
    this.prefix = `${key}:entry:`;
    this.legacy = new Map();
    this.overrides = new Map();
    try {
      this.storage = storage === undefined ? globalThis.localStorage : storage;
      const saved = JSON.parse(this.storage?.getItem(key) || 'null');
      if (saved?.version === 1 && Array.isArray(saved.entries)) {
        for (const entry of saved.entries) {
          if (!Array.isArray(entry) || typeof entry[0] !== 'string' || entry[1] === null ||
              !['object', 'string'].includes(typeof entry[1])) continue;
          this.legacy.set(entry[0], entry[1]);
          super.set(entry[0], entry[1]);
        }
      }
      this.refresh();
    } catch {
      this.failed = true;
    }
    if (storage === undefined && this.storage) globalThis.addEventListener?.('storage', event => {
      if (event.storageArea !== this.storage) return;
      if (event.key === null) {
        this.legacy.clear();
        super.clear();
        for (const [name, entry] of this.overrides) this.apply(name, entry);
        this.refresh();
      } else if (event.key.startsWith(this.prefix)) {
        this.read(event.key.slice(this.prefix.length));
      }
    });
  }

  apply(key, entry) {
    if (entry?.deleted) super.delete(key);
    else if (entry && Object.hasOwn(entry, 'value')) super.set(key, entry.value);
    else if (this.legacy.has(key)) super.set(key, this.legacy.get(key));
    else super.delete(key);
  }

  read(key) {
    if (!this.storage) return;
    try {
      const entry = this.overrides.get(key) || JSON.parse(this.storage.getItem(this.prefix + key) || 'null');
      this.apply(key, entry);
    } catch {
      this.failed = true;
    }
  }

  refresh() {
    const keys = new Set([...super.keys(), ...this.legacy.keys()]);
    try {
      for (let index = 0; index < this.storage?.length; index++) {
        const key = this.storage.key(index);
        if (key?.startsWith(this.prefix)) keys.add(key.slice(this.prefix.length));
      }
    } catch {
      this.failed = true;
    }
    for (const key of keys) this.read(key);
  }

  write(key, entry) {
    this.apply(key, entry);
    try {
      this.storage?.setItem(this.prefix + key, JSON.stringify(entry));
      this.overrides.delete(key);
    } catch {
      this.overrides.set(key, entry);
      this.failed = true;
      globalThis.dispatchEvent?.(new Event('hydraq-draft-storage-error'));
    }
  }

  get(key) { this.read(key); return super.get(key); }
  has(key) { this.read(key); return super.has(key); }
  get size() { this.refresh(); return super.size; }
  entries() { this.refresh(); return super.entries(); }
  [Symbol.iterator]() { return this.entries(); }
  keys() { this.refresh(); return super.keys(); }
  values() { this.refresh(); return super.values(); }
  forEach(callback, thisArg) { this.refresh(); return super.forEach(callback, thisArg); }
  set(key, value) { this.write(key, { value }); return this; }
  delete(key) {
    if (!this.has(key)) return false;
    this.write(key, { deleted: true });
    return true;
  }
  clear() {
    for (const key of this.keys()) this.write(key, { deleted: true });
  }
}
export class ComposerDrafts {
  constructor(storage) { this.records = new PersistentDraftMap('hydraq.drafts.v1',storage); }
  save(key, text, intent, cwd) { this.records.set(key, { text, intent: intent ? { ...intent } : null, cwd }); }
  get(key) { return this.records.get(key) || { text: '', intent: null, cwd: '' }; }
  move(from, to) { if (from !== to && this.records.has(from)) { this.records.set(to, this.records.get(from)); this.records.delete(from); } }
  clear(key, expectedText) { if (this.records.get(key)?.text === expectedText) this.records.delete(key); }
}
