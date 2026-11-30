'use strict';

const $ = (id) => document.getElementById(id);
let tab = null;
let host = null;
let state = null;

function send(message) {
  return chrome.runtime.sendMessage(message).then((reply) => {
    if (!reply || reply.error) throw new Error(reply?.error || 'No answer from the extension.');
    return reply;
  });
}

function showError(text) {
  $('error').textContent = text || '';
  $('error').hidden = !text;
}

function draw() {
  const on = state.enabled;
  $('power').setAttribute('aria-checked', String(on));
  $('host').textContent = host || 'This page can’t be filtered';

  const n = state.blocked;
  $('count').textContent = n === null ? '–' : n.toLocaleString();
  $('count-label').textContent = !on ? 'blocking is off' : n === null ? 'counts unavailable here' : 'blocked on this page';

  $('pause').disabled = !host || !on;
  $('pause').textContent = state.paused ? 'Resume on this site' : 'Pause on this site';
  $('pick').disabled = !host || !on || state.paused;

  $('reset').hidden = !state.custom;
  $('reset').textContent = `Show ${state.custom} hidden element${state.custom === 1 ? '' : 's'} again`;

  const when = state.updatedAt ? new Date(state.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'not yet';
  $('rules').textContent = `${state.rules.toLocaleString()} rules · updated ${when}`;
}

async function load() {
  [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  host = null;
  try {
    const url = new URL(tab?.url || '');
    if (url.protocol === 'http:' || url.protocol === 'https:') host = url.hostname;
  } catch { /* not a web page */ }
  state = await send({ type: 'get-state', host, tabId: tab?.id });
  host = state.host;
  draw();
}

async function act(message, after) {
  showError();
  try {
    await send(message);
    if (after) after();
    await load();
  } catch (err) {
    showError(err.message);
  }
}

$('power').onclick = () => act({ type: 'set-enabled', enabled: !state.enabled });
$('pause').onclick = () => act({ type: 'set-paused', host, paused: !state.paused }, () => chrome.tabs.reload(tab.id));
$('pick').onclick = () => act({ type: 'start-picker', tabId: tab.id }, () => window.close());
$('reset').onclick = () => act({ type: 'clear-custom', host }, () => chrome.tabs.reload(tab.id));
$('refresh').onclick = async () => {
  $('refresh').textContent = 'Updating…';
  try {
    const { ok } = await send({ type: 'refresh-now' });
    if (!ok) showError('Couldn’t download the lists. Try again later.');
    await load();
  } catch (err) {
    showError(err.message);
  }
  $('refresh').textContent = 'Update lists';
};

// Firefox leaves website access switched off until the person grants it. Without it the page
// scripts (cosmetic hiding, YouTube handling) cannot run.
const ORIGINS = ['<all_urls>'];
async function checkAccess() {
  try {
    if (await chrome.permissions.contains({ origins: ORIGINS })) return;
  } catch { return; }
  $('perm').hidden = false;
}
$('grant').onclick = async () => {
  try {
    if (await chrome.permissions.request({ origins: ORIGINS })) { $('perm').hidden = true; await load(); }
  } catch { /* declined */ }
};

checkAccess();
load().catch((err) => showError(err.message));
