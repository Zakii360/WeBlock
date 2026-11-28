'use strict';

// Element picker. Injected from the popup; click something to hide it on
// this site from now on. Esc cancels.

(() => {
  if (window.__weblockPicker) { window.__weblockPicker(); return; }

  const box = document.createElement('div');
  const tip = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #e5484d;background:rgba(229,72,77,.14);border-radius:2px;display:none';
  tip.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;left:50%;top:12px;transform:translateX(-50%);padding:7px 12px;font:13px system-ui,sans-serif;color:#fff;background:#1d1d1f;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.35)';
  tip.textContent = 'Click the thing to hide. Esc to cancel.';

  let target = null;

  const ident = (s) => CSS.escape(s);
  const stable = (s) => s && s.length < 40 && !/\d{4,}|^[a-z]{1,2}-?[0-9a-f]{5,}$/i.test(s);

  function unique(sel) {
    try { return document.querySelectorAll(sel).length === 1; } catch { return false; }
  }

  function part(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id && stable(el.id)) return '#' + ident(el.id);
    const classes = [...el.classList].filter(stable).slice(0, 2).map((c) => '.' + ident(c)).join('');
    let out = tag + classes;
    const parent = el.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === el.tagName);
      if (same.length > 1 && !classes) out += `:nth-of-type(${same.indexOf(el) + 1})`;
    }
    return out;
  }

  function selectorFor(el) {
    const chain = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      chain.unshift(part(node));
      const sel = chain.join(' > ');
      if (node.id && stable(node.id)) return sel;
      if (unique(sel)) return sel;
      node = node.parentElement;
    }
    return chain.join(' > ');
  }

  function move(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement || el === document.body) { box.style.display = 'none'; target = null; return; }
    target = el;
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }

  function stop() {
    document.removeEventListener('mousemove', move, true);
    document.removeEventListener('click', click, true);
    document.removeEventListener('keydown', key, true);
    box.remove();
    tip.remove();
    window.__weblockPicker = () => start();
  }

  function click(e) {
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const selector = selectorFor(target);
    const el = target;
    stop();
    chrome.runtime.sendMessage({ type: 'add-custom', selector }).then((reply) => {
      if (reply && !reply.error) el.style.setProperty('display', 'none', 'important');
    }).catch(() => {});
  }

  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); stop(); }
  }

  function start() {
    document.documentElement.append(box, tip);
    document.addEventListener('mousemove', move, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
  }

  start();
})();
