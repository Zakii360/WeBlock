'use strict';

// Runs inside youtube.com pages (MAIN world, document_start).
//
// Two layers:
//   1. Strip ad data out of the player/next responses before the player reads it.
//   2. If an ad gets through anyway, skip it from the DOM.
// YouTube changes its response shapes often. When ads come back, the key lists
// below are the first place to look.

(() => {
  if (window.__weblockYT) return;
  window.__weblockYT = true;

  const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams', 'adBreakParams'];

  function strip(data) {
    if (!data || typeof data !== 'object') return data;
    // The watch page's /next and player calls sometimes come back as arrays of responses.
    if (Array.isArray(data)) {
      for (const part of data) if (part && typeof part === 'object') strip(part);
      return data;
    }
    for (const key of AD_KEYS) if (key in data) delete data[key];
    const player = data.playerResponse;
    if (player && typeof player === 'object') for (const key of AD_KEYS) delete player[key];
    // Feed/search ads come back as renderer entries inside response arrays.
    const actions = data.onResponseReceivedActions;
    if (Array.isArray(actions)) {
      for (const action of actions) {
        const items = action?.appendContinuationItemsAction?.continuationItems
          || action?.reloadContinuationItemsCommand?.continuationItems;
        if (Array.isArray(items)) {
          for (let i = items.length - 1; i >= 0; i--) if (isAdItem(items[i])) items.splice(i, 1);
        }
      }
    }
    const rich = data.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.richGridRenderer?.contents;
    if (Array.isArray(rich)) {
      for (let i = rich.length - 1; i >= 0; i--) if (isAdItem(rich[i])) rich.splice(i, 1);
    }
    return data;
  }

  function isAdItem(item) {
    if (!item || typeof item !== 'object') return false;
    const content = item.richItemRenderer?.content;
    return Boolean(
      item.adSlotRenderer ||
      item.promotedSparklesWebRenderer ||
      item.displayAdRenderer ||
      content?.adSlotRenderer ||
      content?.promotedSparklesWebRenderer
    );
  }

  // Responses read through fetch().json() and JSON.parse().
  const nativeParse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const out = nativeParse.call(this, text, reviver);
    try { if (out && typeof out === 'object') strip(out); } catch { /* keep going */ }
    return out;
  };

  const nativeJson = Response.prototype.json;
  Response.prototype.json = function () {
    return nativeJson.call(this).then((data) => {
      try { return strip(data); } catch { return data; }
    });
  };

  // ytInitialPlayerResponse is assigned as a plain object by an inline script,
  // so it never goes through JSON.parse.
  for (const name of ['ytInitialPlayerResponse', 'ytInitialData']) {
    let value = window[name];
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => value,
        set(next) {
          try { strip(next); } catch { /* ignore */ }
          value = next;
        }
      });
    } catch { /* ignore */ }
  }

  // ---- DOM fallback -------------------------------------------------------

  let saved = null;

  function onAd(player, video) {
    if (!saved) saved = { muted: video.muted, rate: video.playbackRate };
    video.muted = true;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      try { video.currentTime = video.duration; } catch { /* live ad stream */ }
    }
    video.playbackRate = 16;
    const skip = player.querySelector(
      '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button'
    );
    if (skip) skip.click();
    const close = player.querySelector('.ytp-ad-overlay-close-button');
    if (close) close.click();
  }

  function afterAd(video) {
    if (!saved) return;
    video.muted = saved.muted;
    video.playbackRate = saved.rate === 16 ? 1 : saved.rate;
    saved = null;
  }

  // The "ad blockers are not allowed" wall. Remove it and keep the video going.
  function dropEnforcement() {
    const wall = document.querySelector('ytd-enforcement-message-view-model');
    if (!wall) return;
    wall.closest('tp-yt-paper-dialog')?.remove();
    wall.remove();
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach((el) => el.remove());
    const video = document.querySelector('video');
    if (video && video.paused) video.play().catch(() => {});
    document.documentElement.style.removeProperty('overflow');
    document.body?.style.removeProperty('overflow');
  }

  // YouTube slows or stalls playback for people it thinks are blocking ads: the player sits on a
  // spinner although nothing is wrong with the network. If a video has been buffering for a few
  // seconds and no ad is showing, ask the player to re-fetch from the current position. This is
  // limited to a few nudges per video so it can never loop.
  const STALL_MS = 4000;
  const MAX_NUDGES = 3;
  let stallSince = 0;
  let nudges = 0;
  let nudgedVideo = '';

  function watchStall(player, video) {
    const buffering = player.classList.contains('buffering-mode') && !video.paused && video.readyState < 3;
    const id = player.getVideoData?.().video_id || location.href;
    if (id !== nudgedVideo) { nudgedVideo = id; nudges = 0; stallSince = 0; }
    if (!buffering) { stallSince = 0; return; }
    const now = Date.now();
    if (!stallSince) { stallSince = now; return; }
    if (now - stallSince < STALL_MS || nudges >= MAX_NUDGES) return;
    nudges++;
    stallSince = now;
    try {
      const at = player.getCurrentTime ? player.getCurrentTime() : video.currentTime;
      if (player.seekTo) player.seekTo(at + 0.05, true);
      else video.currentTime = at + 0.05;
    } catch { /* player not ready */ }
  }

  let queued = false;
  function tick() {
    queued = false;
    const player = document.querySelector('.html5-video-player');
    const video = player && player.querySelector('video.html5-main-video');
    if (player && video) {
      if (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')) onAd(player, video);
      else { afterAd(video); watchStall(player, video); }
    }
    dropEnforcement();
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(tick);
  }

  const start = () => {
    new MutationObserver(schedule).observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['class']
    });
    setInterval(schedule, 400);
    schedule();
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
