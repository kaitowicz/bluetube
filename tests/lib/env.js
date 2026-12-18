'use strict';
/* Środowisko renderera do testów: vm + minimalny DOM + localStorage + timery. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createStorage(initial = {}) {
  const store = Object.create(null);
  for (const [k, v] of Object.entries(initial)) store[k] = String(v);
  const api = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    key: (i) => Object.keys(store)[i] ?? null,
  };
  const overrides = Object.create(null);
  return new Proxy(store, {
    get(t, p) {
      if (overrides[p]) return overrides[p];
      if (Object.prototype.hasOwnProperty.call(api, p)) return api[p];
      if (p === 'length') return Object.keys(t).length;
      return t[p];
    },
    set(t, p, v) {
      if (Object.prototype.hasOwnProperty.call(api, p)) { overrides[p] = v; return true; }
      t[p] = String(v);
      return true;
    },
    has(t, p) { return Object.prototype.hasOwnProperty.call(api, p) || !!overrides[p] || p in t; },
    ownKeys(t) { return Reflect.ownKeys(t); },
    getOwnPropertyDescriptor(t, p) {
      if (p in t) return { value: t[p], writable: true, enumerable: true, configurable: true };
      return undefined;
    },
  });
}

function createClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c); else set.delete(c);
      return on;
    },
    _set: set,
  };
}

function createElement(tag = 'div') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    textContent: '',
    value: '',
    checked: false,
    style: {},
    dataset: {},
    classList: createClassList(),
    _innerHTML: '',
    children,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    dispatch(type, event) { (listeners.get(type) || []).forEach((fn) => fn(event)); },
    querySelector(sel) { return el._childrenBySelector?.[sel] || null; },
    querySelectorAll(sel) { return el._childrenBySelector?.[sel] || []; },
    appendChild(c) { children.push(c); return c; },
    closest() { return null; },
    focus() {},
    blur() {},
  };
  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get() { return el._innerHTML; },
    set(v) { el._innerHTML = String(v); },
  });
  return el;
}

function createDocument() {
  const ids = new Map();
  const docListeners = new Map();
  const getById = (id) => {
    if (!ids.has(id)) {
      const el = createElement('div');
      el.id = id;
      ids.set(id, el);
    }
    return ids.get(id);
  };
  const document = {
    documentElement: createElement('html'),
    body: createElement('body'),
    _ids: ids,
    getElementById: (id) => (ids.has(id) ? ids.get(id) : null),
    createElement,
    querySelector(sel) {
      if (sel && sel.startsWith('#') && /^#[\w-]+$/.test(sel)) return getById(sel.slice(1));
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, event) { (docListeners.get(type) || []).forEach((fn) => fn(event)); },
    _ensureId: getById,
  };
  return document;
}

function createManualTimers() {
  let seq = 1;
  const timers = [];
  const sandboxSetTimeout = (fn, ms = 0) => {
    const id = seq++;
    timers.push({ id, fn, ms: Number(ms) || 0, canceled: false, fired: false });
    return id;
  };
  const sandboxClearTimeout = (id) => {
    const t = timers.find((x) => x.id === id);
    if (t) t.canceled = true;
  };
  const flushTimers = (maxDelay = Infinity) => {
    for (const t of [...timers]) {
      if (t.fired || t.canceled || t.ms > maxDelay) continue;
      t.fired = true;
      t.fn();
    }
  };
  return { setTimeout: sandboxSetTimeout, clearTimeout: sandboxClearTimeout, flushTimers, timers };
}

function loadScripts(relFiles, options = {}) {
  const root = path.join(__dirname, '..', '..');
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    isFinite,
    parseFloat,
    parseInt,
    localStorage: options.localStorage || createStorage(),
    document: options.document || createDocument(),
  };
  if (options.manualTimers) {
    const t = createManualTimers();
    sandbox.setTimeout = t.setTimeout;
    sandbox.clearTimeout = t.clearTimeout;
    sandbox._timers = t;
  } else {
    sandbox.setTimeout = setTimeout;
    sandbox.clearTimeout = clearTimeout;
  }
  Object.assign(sandbox, options.globals || {});
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const rel of relFiles) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  const api = new Proxy(sandbox, {
    get(t, p) {
      if (p in t) return t[p];
      if (typeof p !== 'string') return undefined;
      try { return vm.runInContext(p, ctx); } catch (_) { return undefined; }
    },
    set(t, p, v) { t[p] = v; return true; },
  });
  sandbox.__eval = (expr) => vm.runInContext(expr, ctx);
  sandbox.__run = (code) => vm.runInContext(code, ctx);
  return api;
}

module.exports = { createStorage, createDocument, createElement, createClassList, createManualTimers, loadScripts };
