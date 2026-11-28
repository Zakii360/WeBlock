'use strict';

const DEFAULTS = {
  enabled: true,
  whitelistDomains: [],
  customCss: {},
  liveRulesUpdatedAt: 0
};

const WHITELIST_ID_BASE = 1;
const MAX_PAUSED_SITES = 2000;
const LIVE_ID_BASE = 10_001;
const MAX_LIVE_RULES = 25_000;
const REFRESH_ALARM = 'weblock-refresh';
const REFRESH_EVERY_MS = 23 * 60 * 60 * 1000;

// Domain-level rules refreshed daily, between extension releases.
const LIVE_LISTS = [
  ['https://easylist-downloads.adblockplus.org/easylist.txt', 'https://easylist.to/easylist/easylist.txt'],
  ['https://easylist-downloads.adblockplus.org/easyprivacy.txt', 'https://easylist.to/easylist/easyprivacy.txt'],
  ['https://filters.adtidy.org/extension/ublock/filters/3.txt'],
  ['https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext']
];

// ---- helpers --------------------------------------------------------------

function normalizeHost(value) {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!host || host.length > 253) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return null;
  return host;
}

const hostMatches = (host, domain) => host === domain || host.endsWith('.' + domain);

// Lookup keys for a host: "a.b.example.co.uk" gives itself, b.example.co.uk, example.co.uk, co.uk,
// plus the "example.*" style used by filter lists.
function keysFor(host) {
  const parts = host.split('.');
  const keys = [];
  for (let i = 0; i < parts.length; i++) {
    keys.push(parts.slice(i).join('.'));
    for (let j = i + 1; j < parts.length; j++) {
      if (parts.length - j <= 2) keys.push(parts.slice(i, j).join('.') + '.*');
    }
  }
  return keys;
}

async function getSettings() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(DEFAULTS)) };
}

function isPaused(host, settings) {
  return (settings.whitelistDomains || []).some((d) => hostMatches(host, d));
}

// ---- cosmetic data --------------------------------------------------------

let cosmeticPromise = null;

function loadCosmetic() {
  if (!cosmeticPromise) {
    cosmeticPromise = fetch(chrome.runtime.getURL('cosmetic.json'))
      .then((r) => r.json())
      .then((data) => {
        const global = new Set(data.exceptions['*'] || []);
        data.baseCss = data.generic.filter((s) => !global.has(s)).map(rule).join('\n');
        return data;
      })
      .catch((err) => {
        console.warn('[WeBlock] could not load cosmetic.json', err);
        cosmeticPromise = null;
        return { generic: [], specific: {}, exceptions: {}, procedural: {}, scriptlets: {}, baseCss: '' };
      });
  }
  return cosmeticPromise;
}

const rule = (selector) => `${selector}{display:none!important}`;

const safeSelector = (s) => typeof s === 'string' && s.length > 0 && s.length < 800 && !/[{}]|\/\*/.test(s);

function cssFor(data, host, isTop, custom) {
  const keys = keysFor(host);
  const skip = new Set();
  for (const key of keys) for (const s of data.exceptions[key] || []) skip.add(s);

  const out = [];
  if (isTop) {
    if (skip.size) {
      const global = new Set(data.exceptions['*'] || []);
      for (const s of data.generic) if (!global.has(s) && !skip.has(s)) out.push(rule(s));
    } else {
      out.push(data.baseCss);
    }
  }
  for (const key of keys) {
    for (const entry of data.specific[key] || []) {
      const selector = Array.isArray(entry) ? entry[0] : entry;
      if (Array.isArray(entry) && entry[1].some((d) => hostMatches(host, d))) continue;
      if (!skip.has(selector)) out.push(rule(selector));
    }
  }
  for (const s of custom) if (safeSelector(s)) out.push(rule(s));
  return out.join('\n');
}

function collect(table, host) {
  const found = [];
  for (const key of keysFor(host)) {
    for (const entry of table[key] || []) found.push(entry);
  }
  return found;
}

// ---- injection on navigation ---------------------------------------------

async function inject(details) {
  if (details.tabId < 0) return;
  let url;
  try { url = new URL(details.url); } catch { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  const host = normalizeHost(url.hostname);
  if (!host) return;

  const settings = await getSettings();
  if (!settings.enabled || isPaused(host, settings)) return;

  const data = await loadCosmetic();
  const isTop = details.frameId === 0;
  const custom = isTop ? (settings.customCss[host] || []) : [];
  const css = cssFor(data, host, isTop, custom);
  const target = { tabId: details.tabId, frameIds: [details.frameId] };

  if (css) chrome.scripting.insertCSS({ target, css, origin: 'USER' }).catch(() => {});
}

chrome.webNavigation.onCommitted.addListener(inject);

// ---- static and dynamic network rules ------------------------------------

async function rulesetSizes() {
  try {
    const info = await (await fetch(chrome.runtime.getURL('build-info.json'))).json();
    return info.rulesetSizes || [];
  } catch {
    return [];
  }
}

async function syncRulesets(on) {
  const resources = chrome.runtime.getManifest().declarative_net_request?.rule_resources || [];
  if (!resources.length) return;
  const ids = resources.map((r) => r.id);

  if (!on) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ids });
    return;
  }

  // Ship-enabled sets first, then as many of the rest as the shared pool allows.
  const sizes = await rulesetSizes();
  const enabled = new Set(await chrome.declarativeNetRequest.getEnabledRulesets());
  const baseline = resources.filter((r) => r.enabled).map((r) => r.id).filter((id) => !enabled.has(id));
  if (baseline.length) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: baseline }).catch((e) => {
      console.warn('[WeBlock] baseline rulesets', e.message);
    });
  }

  let room = await chrome.declarativeNetRequest.getAvailableStaticRuleCount();
  const extras = [];
  resources.forEach((r, i) => {
    if (r.enabled || enabled.has(r.id)) return;
    const size = sizes[i] || 5000;
    if (size <= room) { extras.push(r.id); room -= size; }
  });
  for (const id of extras) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] }).catch(() => {});
  }
}

// The page-world scripts have to start before the page's own scripts, which a
// script injected from onCommitted can't promise. Registered content scripts do,
// and registering them here (not in the manifest) lets pausing a site skip them.
async function syncScripts(on, paused) {
  const ids = ['wb-runner', 'wb-youtube'];
  await chrome.scripting.unregisterContentScripts({ ids }).catch(() => {});
  if (!on) return;
  const exclude = (domains) => domains.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]);
  const youtube = ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*'];
  await chrome.scripting.registerContentScripts([
    {
      id: 'wb-runner', js: ['runner.js'], world: 'MAIN', runAt: 'document_start',
      matches: ['http://*/*', 'https://*/*'], excludeMatches: exclude(paused)
    },
    {
      id: 'wb-youtube', js: ['youtube.js'], world: 'MAIN', runAt: 'document_start', allFrames: true,
      matches: youtube, excludeMatches: exclude(paused)
    }
  ]);
}

async function applyWhitelist(domains) {
  const clean = [...new Set(domains.map(normalizeHost).filter(Boolean))].slice(0, MAX_PAUSED_SITES);
  const current = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = current
    .filter((r) => r.id >= WHITELIST_ID_BASE && r.id < WHITELIST_ID_BASE + MAX_PAUSED_SITES)
    .map((r) => r.id);
  const addRules = clean.map((domain, i) => ({
    id: WHITELIST_ID_BASE + i,
    priority: 1_000_000,
    action: { type: 'allowAllRequests' },
    condition: { requestDomains: [domain], resourceTypes: ['main_frame', 'sub_frame'] }
  }));
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  return clean;
}

function parseDomainRules(text) {
  const block = new Map();
  const allow = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '!' || line[0] === '[') continue;
    const m = /^(@@)?\|\|([a-z0-9][a-z0-9.-]*[a-z0-9])\^(\$(?:third-party|3p))?$/i.exec(line);
    if (!m) continue;
    const domain = normalizeHost(m[2]);
    if (!domain) continue;
    if (m[1]) allow.add(domain);
    else if (!block.has(domain)) block.set(domain, Boolean(m[3]));
  }
  return { block, allow };
}

async function fetchList(urls) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(45_000) });
      if (!res.ok) continue;
      const text = await res.text();
      if (text.length > 500 && text.length < 20 * 1024 * 1024) return text;
    } catch { /* try the next mirror */ }
  }
  return null;
}

async function refreshLive() {
  const settings = await getSettings();
  if (!settings.enabled) return false;

  const texts = (await Promise.all(LIVE_LISTS.map(fetchList))).filter(Boolean);
  if (!texts.length) return false;

  const block = new Map();
  const allow = new Set();
  for (const text of texts) {
    const parsed = parseDomainRules(text);
    for (const [d, third] of parsed.block) block.set(d, block.get(d) && third);
    for (const d of parsed.allow) allow.add(d);
  }

  const domains = [...block.keys()].filter((d) => !allow.has(d)).sort().slice(0, MAX_LIVE_RULES);
  if (!domains.length) return false;

  const addRules = domains.map((domain, i) => ({
    id: LIVE_ID_BASE + i,
    priority: 1,
    action: { type: 'block' },
    condition: {
      requestDomains: [domain],
      ...(block.get(domain) ? { domainType: 'thirdParty' } : {}),
      resourceTypes: ['script', 'image', 'xmlhttprequest', 'sub_frame', 'ping', 'media', 'font', 'stylesheet', 'other']
    }
  }));

  const current = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = current.filter((r) => r.id >= LIVE_ID_BASE).map((r) => r.id);
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  await chrome.storage.local.set({ liveRulesUpdatedAt: Date.now() });
  return true;
}

async function clearLive() {
  const current = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = current.filter((r) => r.id >= LIVE_ID_BASE).map((r) => r.id);
  if (removeRuleIds.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
}

// ---- state changes --------------------------------------------------------

async function setEnabled(on) {
  await chrome.storage.local.set({ enabled: on });
  await syncRulesets(on);
  await syncScripts(on, (await getSettings()).whitelistDomains);
  if (on) {
    const { liveRulesUpdatedAt } = await getSettings();
    if (Date.now() - liveRulesUpdatedAt > REFRESH_EVERY_MS) refreshLive().catch(() => {});
  } else {
    await clearLive();
    await chrome.storage.local.set({ liveRulesUpdatedAt: 0 });
  }
  return on;
}

async function setPaused(host, paused) {
  const domain = normalizeHost(host);
  if (!domain) throw new Error('This page has no website address WeBlock can pause.');
  const { whitelistDomains } = await getSettings();
  let list = whitelistDomains.map(normalizeHost).filter(Boolean);
  if (paused) {
    if (!list.some((d) => hostMatches(domain, d))) list.push(domain);
  } else {
    list = list.filter((d) => !hostMatches(domain, d));
  }
  if (list.length > MAX_PAUSED_SITES) throw new Error(`WeBlock can pause up to ${MAX_PAUSED_SITES} sites.`);
  const saved = await applyWhitelist(list);
  await chrome.storage.local.set({ whitelistDomains: saved });
  await syncScripts((await getSettings()).enabled, saved);
  return saved;
}

async function addCustom(host, selector) {
  const domain = normalizeHost(host);
  if (!domain || !safeSelector(selector)) throw new Error('That element could not be saved.');
  const { customCss } = await getSettings();
  const list = customCss[domain] || [];
  if (!list.includes(selector)) list.push(selector);
  customCss[domain] = list.slice(-200);
  await chrome.storage.local.set({ customCss });
}

async function clearCustom(host) {
  const domain = normalizeHost(host);
  const { customCss } = await getSettings();
  delete customCss[domain];
  await chrome.storage.local.set({ customCss });
}

async function matchedCount(tabId) {
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    return rulesMatchedInfo.length;
  } catch {
    return null;
  }
}

// ---- messages -------------------------------------------------------------

const handlers = {
  async 'get-state'(msg) {
    const host = normalizeHost(msg.host);
    const settings = await getSettings();
    return {
      enabled: settings.enabled,
      host,
      paused: host ? isPaused(host, settings) : false,
      custom: host ? (settings.customCss[host] || []).length : 0,
      blocked: Number.isInteger(msg.tabId) ? await matchedCount(msg.tabId) : null,
      updatedAt: settings.liveRulesUpdatedAt,
      rulesets: (await chrome.declarativeNetRequest.getEnabledRulesets()).length,
      rules: await enabledRuleTotal()
    };
  },
  async 'set-enabled'(msg) { return { enabled: await setEnabled(Boolean(msg.enabled)) }; },
  async 'set-paused'(msg) { await setPaused(msg.host, Boolean(msg.paused)); return {}; },
  async 'refresh-now'() { return { ok: await refreshLive() }; },
  async 'start-picker'(msg) {
    await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ['picker.js'] });
    return {};
  },
  async 'add-custom'(msg, sender) {
    let host = null;
    try { host = new URL(sender.tab?.url || '').hostname; } catch { /* handled below */ }
    await addCustom(host, msg.selector);
    return {};
  },
  async 'clear-custom'(msg) { await clearCustom(msg.host); return {}; },
  async 'page-config'(msg, sender) {
    let host = null;
    try { host = normalizeHost(new URL(sender.url || '').hostname); } catch { /* ignore */ }
    if (!host) return { active: false };
    const settings = await getSettings();
    if (!settings.enabled || isPaused(host, settings)) return { active: false };
    const data = await loadCosmetic();
    const procedural = collect(data.procedural, host)
      .filter((e) => !(e[2] && e[2].some((d) => hostMatches(host, d))))
      .map((e) => [e[0], e[1]]);
    return { active: true, procedural };
  }
};

async function enabledRuleTotal() {
  const sizes = await rulesetSizes();
  const resources = chrome.runtime.getManifest().declarative_net_request?.rule_resources || [];
  const on = new Set(await chrome.declarativeNetRequest.getEnabledRulesets());
  return resources.reduce((sum, r, i) => sum + (on.has(r.id) ? sizes[i] || 0 : 0), 0);
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string' || !handlers[msg.type]) return false;
  handlers[msg.type](msg, sender)
    .then(respond)
    .catch((err) => respond({ error: err.message || 'Something went wrong.' }));
  return true;
});

// ---- lifecycle ------------------------------------------------------------

async function boot(installed) {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const missing = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (stored[k] === undefined) missing[k] = v;
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);

  const settings = await getSettings();
  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true }).catch(() => {});
  await syncRulesets(settings.enabled);
  await applyWhitelist(settings.whitelistDomains);
  await syncScripts(settings.enabled, settings.whitelistDomains);
  chrome.alarms.create(REFRESH_ALARM, { periodInMinutes: 24 * 60 });
  if (settings.enabled && (installed || Date.now() - settings.liveRulesUpdatedAt > REFRESH_EVERY_MS)) {
    await refreshLive().catch((e) => console.warn('[WeBlock] list refresh failed', e));
  }
}

chrome.runtime.onInstalled.addListener(() => boot(true).catch((e) => console.error('[WeBlock] setup', e)));
chrome.runtime.onStartup.addListener(() => boot(false).catch((e) => console.error('[WeBlock] startup', e)));
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === REFRESH_ALARM) refreshLive().catch((e) => console.warn('[WeBlock] list refresh failed', e));
});
