'use strict';

// Turns the cosmetic half of ABP/uBO filter lines into plain data.
//
//   ##.ad                      hide (generic)
//   site.com##.ad              hide on site.com
//   site.com#@#.ad             exception
//   site.com##div:has-text(x)  procedural, handled in content.js
//   site.com##+js(name, a, b)  scriptlet, handled in scriptlets.js

const DOMAIN_RE = /^(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|\*)\.)*(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|\*)$/;

// Things Chrome's CSS parser can't do. Anything matching is dropped or
// sent to the procedural path.
const NOT_CSS = /:-abp-|:contains\(|:matches-|:xpath\(|:nth-ancestor\(|:min-text-length\(|:watch-attr\(|:others\(|:shadow\(|:remove\(|:style\(|:upward\(|:has-text\(|:not\(\s*:has-text|\/\*/;

const PROC_OPS = ['has-text', 'upward', 'remove'];

const SCRIPTLET_ALIASES = {
  'set-constant': 'set', set: 'set',
  'abort-on-property-read': 'aopr', aopr: 'aopr',
  'abort-on-property-write': 'aopw', aopw: 'aopw',
  'abort-current-script': 'acs', acs: 'acs', 'abort-current-inline-script': 'acs', acis: 'acs',
  'json-prune': 'jsonprune', 'json-prune-fetch-response': 'jsonprune',
  'no-fetch-if': 'nofetch', 'prevent-fetch': 'nofetch',
  'no-setTimeout-if': 'nostif', nostif: 'nostif', 'prevent-setTimeout': 'nostif',
  'no-setInterval-if': 'nosiif', nosiif: 'nosiif', 'prevent-setInterval': 'nosiif',
  'addEventListener-defuser': 'aeld', aeld: 'aeld', 'prevent-addEventListener': 'aeld',
  'window.open-defuser': 'nowoif', nowoif: 'nowoif', 'no-window-open-if': 'nowoif',
  'remove-attr': 'ra', ra: 'ra',
  'remove-class': 'rc', rc: 'rc'
};

function parseDomains(part) {
  const include = [];
  const exclude = [];
  if (!part) return { include, exclude, ok: true };
  for (const raw of part.split(',')) {
    let d = raw.trim().toLowerCase();
    if (!d) continue;
    const neg = d.startsWith('~');
    if (neg) d = d.slice(1);
    d = d.replace(/^\.+|\.+$/g, '');
    if (!DOMAIN_RE.test(d)) return { include, exclude, ok: false };
    (neg ? exclude : include).push(d);
  }
  return { include, exclude, ok: include.length > 0 || exclude.length > 0 };
}

// Split "a, b\, c" on commas that aren't escaped, and honour simple quotes.
function splitArgs(text) {
  const out = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      cur += text[i + 1];
      i++;
    } else if (quote) {
      if (ch === quote) quote = null; else cur += ch;
    } else if ((ch === '"' || ch === "'") && cur.trim() === '') {
      quote = ch;
      cur = '';
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

// Reads one balanced "(...)" starting at text[start] === '('.
function readParens(text, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
  }
  return -1;
}

// "div.x:has-text(Sponsored):upward(2)" -> { base: "div.x", ops: [["has-text","Sponsored"],["upward","2"]] }
function parseProcedural(selector) {
  const first = selector.search(/:(?:has-text|upward|remove)\(/);
  if (first < 0) return null;
  const base = selector.slice(0, first).trim();
  if (!base || NOT_CSS.test(base.replace(/:(?:has-text|upward|remove)\(.*$/, ''))) return null;
  const ops = [];
  let i = first;
  while (i < selector.length) {
    const m = /^:(has-text|upward|remove)\(/.exec(selector.slice(i));
    if (!m) return null;
    const open = i + m[0].length - 1;
    const close = readParens(selector, open);
    if (close < 0) return null;
    ops.push([m[1], selector.slice(open + 1, close)]);
    i = close + 1;
  }
  if (!ops.length) return null;
  for (const [name, arg] of ops) {
    if (!PROC_OPS.includes(name)) return null;
    if (name === 'has-text' && !arg) return null;
  }
  return { base, ops };
}

function parseLine(raw) {
  const line = raw.trim();
  if (!line || line.startsWith('!') || line.startsWith('[')) return null;

  // The domain part can hold commas, ~ and *, never spaces, # or $.
  const m = /^([^#$@\s]*)(#@#|#\?#|##)(.+)$/.exec(line);
  if (!m) return null;
  const domainPart = m[1];
  const kind = m[2];
  const body = m[3].trim();
  if (!body || body.startsWith('^')) return null;

  const dom = parseDomains(domainPart);
  if (!dom.ok && domainPart) return null;

  if (body.startsWith('+js(')) {
    if (kind === '#@#' || !body.endsWith(')')) return null;
    const args = splitArgs(body.slice(4, -1));
    const name = SCRIPTLET_ALIASES[args[0]];
    if (!name) return null;
    if (!dom.include.length) return null; // never run a scriptlet on every page
    return { type: 'scriptlet', ...dom, scriptlet: [name, ...args.slice(1)] };
  }

  if (body.length > 800 || /[{}\u0000-\u001f]/.test(body)) return null;

  const proc = parseProcedural(body);
  if (proc) {
    if (kind === '#@#' || !dom.include.length) return null; // procedural is per-site only
    return { type: 'procedural', ...dom, base: proc.base, ops: proc.ops };
  }

  if (NOT_CSS.test(body)) return null;
  return { type: kind === '#@#' ? 'exception' : 'hide', ...dom, selector: body };
}

function pushTo(map, key, value) {
  (map[key] || (map[key] = [])).push(value);
}

// Collapse parsed lines into the lookup tables the extension ships.
function buildCosmeticData(lines, limits = {}) {
  const maxGeneric = limits.generic ?? 60000;
  const maxSpecific = limits.specific ?? 120000;
  const data = { generic: [], specific: {}, exceptions: {}, procedural: {}, scriptlets: {} };
  const seen = new Set();
  const stats = { generic: 0, specific: 0, exceptions: 0, procedural: 0, scriptlets: 0, skipped: 0 };

  for (const raw of lines) {
    if (!/#[@?]?#/.test(raw)) continue;
    const r = parseLine(raw);
    if (!r) { stats.skipped++; continue; }

    const dedupe = JSON.stringify([r.type, r.include, r.exclude, r.selector, r.base, r.ops, r.scriptlet]);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    if (r.type === 'hide') {
      if (!r.include.length) {
        if (stats.generic >= maxGeneric) { stats.skipped++; continue; }
        data.generic.push(r.selector);
        stats.generic++;
        for (const d of r.exclude) pushTo(data.exceptions, d, r.selector);
      } else {
        if (stats.specific >= maxSpecific) { stats.skipped++; continue; }
        const entry = r.exclude.length ? [r.selector, r.exclude] : r.selector;
        for (const d of r.include) pushTo(data.specific, d, entry);
        stats.specific++;
      }
    } else if (r.type === 'exception') {
      if (!r.include.length) {
        pushTo(data.exceptions, '*', r.selector);
      } else {
        for (const d of r.include) pushTo(data.exceptions, d, r.selector);
      }
      stats.exceptions++;
    } else if (r.type === 'procedural') {
      const entry = [r.base, r.ops];
      if (r.exclude.length) entry.push(r.exclude);
      for (const d of r.include) pushTo(data.procedural, d, entry);
      stats.procedural++;
    } else if (r.type === 'scriptlet') {
      for (const d of r.include) pushTo(data.scriptlets, d, r.scriptlet);
      stats.scriptlets++;
    }
  }

  data.generic = [...new Set(data.generic)];
  return { data, stats };
}

module.exports = { parseLine, parseProcedural, splitArgs, buildCosmeticData, SCRIPTLET_ALIASES };
