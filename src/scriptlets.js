// Page-world helpers, the same idea as uBlock Origin's scriptlets.
//
// This file is not loaded as-is. scripts/build-rules.js pastes it into
// runner.js (see scripts/runner.tpl.js), which runs in the page's own JS world
// before any page script. Each entry in `list` is [name, ...args]; the names
// are the short ones from scripts/lib/cosmetic.js.

function runScriptlets(list) {
  const win = window;
  const MAX_PATTERN = 200;

  const needle = (text) => {
    if (!text) return () => true;
    const m = /^\/(.+)\/([gimsu]*)$/.exec(text);
    // Patterns come from the filter lists. Overlong ones are treated as plain
    // text rather than compiled. This bounds pattern size; it is not a full
    // ReDoS mitigation.
    if (m && m[1].length <= MAX_PATTERN) {
      try { const re = new RegExp(m[1], m[2].replace('g', '')); return (s) => re.test(s); } catch { /* fall through */ }
    }
    return (s) => String(s).includes(text);
  };

  const constants = {
    undefined: undefined, null: null, true: true, false: false, yes: 'yes', no: 'no',
    '': '', emptyStr: '', emptyArr: [], emptyObj: {}, '[]': [], '{}': {},
    noopFunc: () => {}, trueFunc: () => true, falseFunc: () => false,
    '0': 0, '1': 1, '-1': -1
  };

  // Walk "a.b.c". If a link in the chain doesn't exist yet, wait for the page
  // to create it and carry on from there.
  function trap(owner, chain, leaf) {
    const dot = chain.indexOf('.');
    const prop = dot < 0 ? chain : chain.slice(0, dot);
    if (dot < 0) { leaf(owner, prop); return; }
    const rest = chain.slice(dot + 1);
    const here = owner[prop];
    if (here && (typeof here === 'object' || typeof here === 'function')) { trap(here, rest, leaf); return; }
    let value = here;
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get: () => value,
        set(next) {
          value = next;
          if (next && (typeof next === 'object' || typeof next === 'function')) trap(next, rest, leaf);
        }
      });
    } catch { /* locked down by the page */ }
  }

  function prune(obj, path) {
    if (!obj || typeof obj !== 'object') return;
    const i = path.indexOf('.');
    const key = i < 0 ? path : path.slice(0, i);
    const rest = i < 0 ? '' : path.slice(i + 1);
    if (key === '[]' || key === '*') {
      for (const k of Object.keys(obj)) { if (rest) prune(obj[k], rest); else delete obj[k]; }
    } else if (rest) {
      prune(obj[key], rest);
    } else if (key in obj) {
      delete obj[key];
    }
  }

  function has(obj, path) {
    if (!obj || typeof obj !== 'object') return false;
    const i = path.indexOf('.');
    const key = i < 0 ? path : path.slice(0, i);
    const rest = i < 0 ? '' : path.slice(i + 1);
    if (key === '[]' || key === '*') return Object.keys(obj).some((k) => (rest ? has(obj[k], rest) : true));
    return rest ? has(obj[key], rest) : key in obj;
  }

  const tools = {
    set(chain, value) {
      if (!chain || !(value in constants)) {
        if (!/^-?\d+$/.test(value || '')) return;
        constants[value] = Number(value);
      }
      const v = constants[value];
      trap(win, chain, (o, p) => {
        try { Object.defineProperty(o, p, { configurable: true, get: () => v, set() {} }); } catch { /* ignore */ }
      });
    },

    aopr(chain) {
      trap(win, chain, (o, p) => {
        let stored = o[p];
        try {
          Object.defineProperty(o, p, {
            configurable: true,
            get() { throw new ReferenceError(p); },
            set(v) { stored = v; }
          });
        } catch { /* ignore */ }
        void stored;
      });
    },

    aopw(chain) {
      trap(win, chain, (o, p) => {
        const stored = o[p];
        try {
          Object.defineProperty(o, p, { configurable: true, get: () => stored, set() { throw new ReferenceError(p); } });
        } catch { /* ignore */ }
      });
    },

    acs(chain, text) {
      const match = needle(text);
      const me = document.currentScript;
      trap(win, chain, (o, p) => {
        let stored = o[p];
        try {
          Object.defineProperty(o, p, {
            configurable: true,
            get() {
              const s = document.currentScript;
              if (s && s !== me && !s.src && match(s.textContent)) throw new ReferenceError(p);
              return stored;
            },
            set(v) { stored = v; }
          });
        } catch { /* ignore */ }
      });
    },

    jsonprune(paths, required) {
      const drop = (paths || '').split(/\s+/).filter(Boolean);
      const need = (required || '').split(/\s+/).filter(Boolean);
      if (!drop.length) return;
      const clean = (o) => {
        if (!o || typeof o !== 'object') return o;
        if (need.length && !need.every((p) => has(o, p))) return o;
        for (const p of drop) prune(o, p);
        return o;
      };
      const parse = JSON.parse;
      JSON.parse = new Proxy(parse, { apply: (t, self, args) => clean(Reflect.apply(t, self, args)) });
      const json = Response.prototype.json;
      Response.prototype.json = new Proxy(json, {
        apply: (t, self, args) => Reflect.apply(t, self, args).then(clean)
      });
    },

    nofetch(text) {
      const match = needle(text);
      const real = win.fetch;
      win.fetch = new Proxy(real, {
        apply(target, self, args) {
          const req = args[0];
          const url = typeof req === 'string' ? req : req?.url || String(req);
          if (match(url)) return Promise.resolve(new Response('', { status: 200 }));
          return Reflect.apply(target, self, args);
        }
      });
    },

    nostif(text, delay) { timer('setTimeout', text, delay); },
    nosiif(text, delay) { timer('setInterval', text, delay); },

    aeld(type, text) {
      const matchType = needle(type);
      const matchFn = needle(text);
      const real = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = new Proxy(real, {
        apply(target, self, args) {
          const fn = args[1];
          const src = typeof fn === 'function' ? fn.toString() : fn?.handleEvent ? fn.handleEvent.toString() : '';
          if (matchType(String(args[0])) && matchFn(src)) return undefined;
          return Reflect.apply(target, self, args);
        }
      });
    },

    nowoif(text) {
      const match = needle(text);
      const real = win.open;
      win.open = new Proxy(real, {
        apply(target, self, args) {
          if (match(String(args[0] ?? ''))) return null;
          return Reflect.apply(target, self, args);
        }
      });
    },

    ra(attr, selector) { watchDom(selector || `[${attr}]`, (el) => attr.split('|').forEach((a) => el.removeAttribute(a))); },
    rc(cls, selector) { watchDom(selector || `.${cls.split('|')[0]}`, (el) => cls.split('|').forEach((c) => el.classList.remove(c))); }
  };

  function timer(fn, text, delay) {
    const match = needle(text);
    const wantDelay = delay === undefined || delay === '' ? null : Number(delay);
    const real = win[fn];
    win[fn] = new Proxy(real, {
      apply(target, self, args) {
        const cb = args[0];
        const src = typeof cb === 'function' ? cb.toString() : String(cb);
        if (match(src) && (wantDelay === null || Number(args[1]) === wantDelay)) return 0;
        return Reflect.apply(target, self, args);
      }
    });
  }

  function watchDom(selector, action) {
    const run = () => { try { document.querySelectorAll(selector).forEach(action); } catch { /* bad selector */ } };
    run();
    new MutationObserver(run).observe(document, { childList: true, subtree: true, attributes: true });
  }

  for (const [name, ...args] of list) {
    try { if (typeof tools[name] === 'function') tools[name](...args); } catch { /* one bad scriptlet shouldn't stop the rest */ }
  }
}
