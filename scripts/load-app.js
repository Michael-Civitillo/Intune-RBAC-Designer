// Runs the app's own scripts in Node, without a browser, so that its logic can be tested directly.
//
//   const app = loadApp();
//   app.run(() => roles.length)                 // runs inside the app, returns a plain copy
//   app.run(name => makeRole({ name }), 'X')    // arguments are copied in
//
// The page itself isn't there: anything that touches it gets an object that quietly accepts
// everything. The scripts are the ones index.html loads, in the same order.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

// Stands in for any element, list or function a browser would provide
function anything() {
  const target = function () {};
  return new Proxy(target, {
    get: (t, name) => {
      if (name === Symbol.toPrimitive) return () => '';
      if (name === Symbol.iterator) return function* () {};
      if (name in t) return t[name];
      return anything();
    },
    set: (t, name, value) => { t[name] = value; return true; },
    apply: () => anything(),
    construct: () => anything(),
  });
}

// `saved` is what the browser's storage holds; `blocked` is a browser that lets no site use it
function loadApp({ saved = {}, blocked = false } = {}) {
  const store = new Map(Object.entries(saved).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const started = [];
  const listeners = {};   // what the page's code wants to hear about: event name -> functions
  const context = {
    console, TextEncoder, TextDecoder, Blob, URL, setTimeout, clearTimeout, structuredClone,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
      clear: () => store.clear(),
    },
    document: Object.assign(anything(), {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') started.push(fn); },
    }),
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 0,
  };
  if (blocked) Object.defineProperty(context, 'localStorage', { get() { throw new Error('SecurityError'); } });
  // The few things app.js looks up as it loads
  context.document.getElementById = id => (id === 'tooltip' ? anything() : null);
  context.window = context.self = context;
  context.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  vm.createContext(context);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).filter(src => !src.includes('html2canvas'));
  scripts.forEach(src => vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), context, { filename: src }));

  // What the page does as it opens, minus the drawing
  vm.runInContext(`
    render = renderSidebar = renderMainPanel = closeDialog = hideToast = () => {};
    showToast = (text, type, action) => { lastToast = { text, type, action }; };
    var lastToast = null;
    loadGraphIds(); loadState(); recogniseAll();
  `, context);

  return {
    scripts,
    store,
    // Something the window would hear about, for whatever has asked for it
    tell(type, event = {}) { (listeners[type] || []).forEach(fn => fn(event)); },
    run(fn, ...args) {
      const result = vm.runInContext(`(${fn})(...${JSON.stringify(args)})`, context);
      if (result === undefined) return undefined;
      return JSON.parse(JSON.stringify(result, (_k, v) => (Object.prototype.toString.call(v) === '[object Set]' ? [...v] : v)));
    },
    // For results that aren't plain data, such as the bytes of a file
    raw(fn, ...args) { return vm.runInContext(`(${fn})(...${JSON.stringify(args)})`, context); },
  };
}

module.exports = { loadApp };
