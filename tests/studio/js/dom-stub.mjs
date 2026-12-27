// A minimal fake browser for booting app.js in node (not a test file itself). Just enough DOM for the studio's
// boot: elements with innerHTML/textContent/classList/listeners, a canvas with a no-op 2D context, location,
// history, sessionStorage, requestAnimationFrame. innerHTML is not parsed: querySelector returns a stub per selector.

export function installDom({ url = 'http://127.0.0.1:8798/', width = 1280, height = 800 } = {}) {
  const g = globalThis;
  const toasts = [];

  function ctx2d() {
    const target = { canvas: null, measureText: (s) => ({ width: String(s).length * 7 }) };
    return new Proxy(target, {
      get: (t, k) => (k in t ? t[k] : () => {}),
      set: (t, k, v) => {
        t[k] = v;
        return true;
      },
      has: () => true,
    });
  }

  class El {
    constructor(tag = 'div', id = '') {
      this.tagName = String(tag).toUpperCase();
      this.id = id;
      this.children = [];
      this.parentNode = null;
      this._html = '';
      this.textContent = '';
      this.className = '';
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.dataset = {};
      this.style = {};
      this.width = 0;
      this.height = 0;
      this._l = {};
      this._q = new Map();
      const cls = new Set();
      this.classList = {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)),
        contains: (c) => cls.has(c),
      };
    }

    set innerHTML(v) {
      this._html = String(v);
      this._q.clear();
      this.children = [];
    }

    get innerHTML() {
      return this._html;
    }

    get firstElementChild() {
      return this.children[0] || null;
    }

    addEventListener(t, f) {
      (this._l[t] = this._l[t] || []).push(f);
    }

    removeEventListener(t, f) {
      this._l[t] = (this._l[t] || []).filter((x) => x !== f);
    }

    dispatch(t, ev = {}) {
      for (const f of this._l[t] || []) f({ preventDefault() {}, stopPropagation() {}, target: this, ...ev });
    }

    querySelector(sel) {
      if (!this._html) return null;
      if (!this._q.has(sel)) this._q.set(sel, new El('div'));
      return this._q.get(sel);
    }

    querySelectorAll() {
      return [];
    }

    appendChild(c) {
      this.children.push(c);
      c.parentNode = this;
      return c;
    }

    get childNodes() {
      return this.children;
    }

    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
      this.parentNode = null;
    }

    contains(x) {
      return x === this;
    }

    closest() {
      return null;
    }

    setAttribute(name, val) { (this.attrs ??= {})[name] = String(val); }
    getAttribute(name) { return this.attrs?.[name] ?? null; }
    removeAttribute(name) { if (this.attrs) delete this.attrs[name]; }
    focus() {}
    blur() {}
    setSelectionRange() {}
    scrollIntoView() {}
    setPointerCapture() {}
    releasePointerCapture() {}

    getBoundingClientRect() {
      return { left: 0, top: 0, width, height, right: width, bottom: height };
    }

    getContext() {
      return ctx2d();
    }
  }

  const ids = ['tela', 'alto', 'basso', 'claude', 'pannello', 'avvio', 'palette', 'tasti', 'avvisi'];
  const els = Object.fromEntries(ids.map((id) => [id, new El(id === 'tela' ? 'canvas' : 'div', id)]));
  els.avvio.hidden = true;
  els.palette.hidden = true;
  els.tasti.hidden = true;
  const origAppend = els.avvisi.appendChild.bind(els.avvisi);
  els.avvisi.appendChild = (c) => {
    toasts.push({ testo: c.textContent, tipo: c.className });
    return origAppend(c);
  };

  const docListeners = {};
  g.document = {
    getElementById: (id) => els[id] || null,
    createElement: (tag) => new El(tag),
    addEventListener: (t, f) => (docListeners[t] = docListeners[t] || []).push(f),
    removeEventListener() {},
    fonts: undefined,
    body: new El('body'),
  };
  g.window = g;
  g.devicePixelRatio = 2;
  const winListeners = {};
  g.addEventListener = (t, f) => (winListeners[t] = winListeners[t] || []).push(f);
  g.removeEventListener = () => {};
  g.confirm = () => true;
  let loc = new URL(url);
  Object.defineProperty(g, 'location', { configurable: true, get: () => loc });
  g.history = { state: null, replaceState: (_s, _t, u) => { loc = new URL(u, loc.href); } };
  const ss = new Map();
  g.sessionStorage = {
    getItem: (k) => (ss.has(k) ? ss.get(k) : null),
    setItem: (k, v) => ss.set(k, String(v)),
    removeItem: (k) => ss.delete(k),
  };
  let rafOn = true;
  let frames = 0;
  g.requestAnimationFrame = (f) => {
    if (!rafOn) return 0;
    return setTimeout(() => {
      frames++;
      if (rafOn) f(performance.now());
    }, 16);
  };
  const realFetch = g.fetch;
  g.fetch = (u, o) => realFetch(new URL(String(u), loc.href), o);

  return {
    els, toasts, El,
    frames: () => frames,
    keydown: (key, extra = {}) => (winListeners.keydown || []).forEach((f) => f({ key, preventDefault() {}, target: g.document, ...extra })),
    stop() {
      rafOn = false;
    },
  };
}
