/* Tab-scoped access and encrypted workspace recovery. No password is stored. */
(() => {
  if (window.DoseGuardSession) return;
  const scope = new URL('./', location.href).pathname;
  const tokenKey = `doseguard-session:${scope}`;
  const stateKey = `${tokenKey}:state`;
  function base64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  }
  function bytes(text) { return Uint8Array.from(atob(text), character => character.charCodeAt(0)); }
  let current = null, database, writes = Promise.resolve();
  function openDatabase() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('doseguard-browser-sessions', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sessions', {keyPath: 'id'});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return database;
  }
  async function transaction(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', mode);
      const request = operation(tx.objectStore('sessions'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('Session storage is unavailable.'));
    });
  }
  async function get() {
    const id = sessionStorage.getItem(tokenKey);
    if (!id) return null;
    if (current?.id === id) return current;
    const record = await transaction('readonly', store => store.get(id));
    if (!record || record.scope !== scope) {
      sessionStorage.removeItem(tokenKey);
      return null;
    }
    current = record;
    return record;
  }
  async function save(baseKey, name) {
    const previousId = sessionStorage.getItem(tokenKey);
    const record = {
      id: crypto.randomUUID(), scope, name: name.trim().replace(/\s+/g, ' ').slice(0, 40), baseKey,
      workspaceKey: await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt'])
    };
    await transaction('readwrite', store => store.put(record));
    sessionStorage.setItem(tokenKey, record.id);
    current = record;
    if (previousId) await transaction('readwrite', store => store.delete(previousId));
    return record;
  }
  function encode(value) {
    return JSON.stringify(value, (_, item) => item instanceof Map ? {doseguardType: 'Map', entries: [...item]}
      : item instanceof Set ? {doseguardType: 'Set', entries: [...item]} : item);
  }
  function decode(value) {
    return JSON.parse(value, (_, item) => item?.doseguardType === 'Map' ? new Map(item.entries)
      : item?.doseguardType === 'Set' ? new Set(item.entries) : item);
  }
  function writeState(value) {
    const record = current;
    if (!record) return Promise.resolve();
    const text = encode(value);
    writes = writes.catch(() => {}).then(async () => {
      if (current !== record) return;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, record.workspaceKey, new TextEncoder().encode(text));
      if (current !== record) return;
      // Keep encrypted workspace data in the same tab as its session reference.
      sessionStorage.setItem(stateKey, JSON.stringify({id: record.id, iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext))}));
    });
    return writes;
  }
  async function readState() {
    const record = await get();
    if (!record) return null;
    const cached = sessionStorage.getItem(stateKey);
    const state = cached ? JSON.parse(cached) : null;
    if (state && state.id !== record.id) return null;
    if (!state && !record.stateCipher) return null;
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: state ? bytes(state.iv) : record.stateIv}, record.workspaceKey, state ? bytes(state.ciphertext) : record.stateCipher);
    return decode(new TextDecoder().decode(plain));
  }
  async function clear() {
    const id = sessionStorage.getItem(tokenKey);
    current = null;
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(stateKey);
    await writes.catch(() => {});
    if (id) await transaction('readwrite', store => store.delete(id));
  }
  window.DoseGuardSession = {get, save, clear, writeState, readState};
})();
