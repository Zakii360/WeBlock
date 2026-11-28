'use strict';

// Isolated-world script. Most blocking happens elsewhere (network rules,
// CSS inserted by background.js); this handles what CSS can't:
//   - procedural filters (:has-text, :upward, :remove)
//   - Google's #google_vignette interstitial
//   - the element picker

(() => {
  if (!globalThis.chrome?.runtime?.id) return;

  // --- #google_vignette ----------------------------------------------------
  // Google shows the full-screen vignette by navigating to this hash.
  function dropVignetteHash() {
    if (location.hash.startsWith('#google_vignette')) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
  }
  dropVignetteHash();
  window.addEventListener('hashchange', dropVignetteHash);

  // --- procedural filters --------------------------------------------------
  let rules = [];
  let timer = 0;

  function textMatcher(arg) {
    const m = /^\/(.*)\/([gimsu]*)$/.exec(arg);
    if (m) {
      try { const re = new RegExp(m[1], m[2].replace('g', '')); return (s) => re.test(s); } catch { return () => false; }
    }
    return (s) => s.includes(arg);
  }

  function apply(rule) {
    let nodes;
    try { nodes = [...document.querySelectorAll(rule.base)]; } catch { return; }
    for (const [op, arg] of rule.ops) {
      if (op === 'has-text') {
        const test = textMatcher(arg);
        nodes = nodes.filter((n) => test(n.textContent || ''));
      } else if (op === 'upward') {
        const n = Number(arg);
        nodes = nodes.map((el) => {
          if (Number.isInteger(n)) { let p = el; for (let i = 0; i < n && p; i++) p = p.parentElement; return p; }
          return el.parentElement && el.parentElement.closest(arg);
        }).filter(Boolean);
      } else if (op === 'remove') {
        for (const el of nodes) el.remove();
        return;
      }
    }
    for (const el of nodes) el.style.setProperty('display', 'none', 'important');
  }

  function run() {
    timer = 0;
    for (const rule of rules) apply(rule);
  }

  function schedule() {
    if (timer || !rules.length) return;
    timer = setTimeout(run, 150);
  }

  function startProcedural(list) {
    rules = list.map(([base, ops]) => ({ base, ops }));
    if (!rules.length) return;
    new MutationObserver(schedule).observe(document, { childList: true, subtree: true, characterData: true });
    schedule();
  }

  chrome.runtime.sendMessage({ type: 'page-config' }).then((reply) => {
    if (reply && reply.active && reply.procedural?.length) startProcedural(reply.procedural);
  }).catch(() => {});
})();
