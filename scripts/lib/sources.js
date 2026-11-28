'use strict';

const UBO = 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/';
const UBO_CDN = 'https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssets@master/filters/';
const ADG = 'https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/filters/';

// Order matters: earlier lists win when the rule budget runs out.
// `local` lists live in this repo; the rest are downloaded by fetch-lists.js.
// `optional` lists are skipped, not fatal, when they can't be downloaded.
const SOURCES = [
  { file: 'weblock.txt', local: true },
  { file: 'ubo-filters.txt', urls: [UBO + 'filters.txt', UBO_CDN + 'filters.txt'] },
  { file: 'easylist.txt', urls: ['https://easylist-downloads.adblockplus.org/easylist.txt', 'https://easylist.to/easylist/easylist.txt'] },
  { file: 'easyprivacy.txt', urls: ['https://easylist-downloads.adblockplus.org/easyprivacy.txt', 'https://easylist.to/easylist/easyprivacy.txt'] },
  { file: 'ubo-privacy.txt', optional: true, urls: [UBO + 'privacy.txt', UBO_CDN + 'privacy.txt'] },
  { file: 'adguard-tracking.txt', optional: true, urls: ['https://filters.adtidy.org/extension/ublock/filters/3.txt', ADG + 'filter_3_Spyware/filter.txt'] },
  { file: 'adguard-url-tracking.txt', optional: true, urls: ['https://filters.adtidy.org/extension/ublock/filters/17.txt', ADG + 'filter_17_TrackParam/filter.txt'] },
  { file: 'peter-lowe.txt', optional: true, urls: ['https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext'] },
  { file: 'ubo-badware.txt', optional: true, urls: [UBO + 'badware.txt', UBO_CDN + 'badware.txt'] },
  { file: 'ubo-annoyances-others.txt', urls: [UBO + 'annoyances-others.txt', UBO_CDN + 'annoyances-others.txt'] },
  { file: 'ubo-annoyances-cookies.txt', urls: [UBO + 'annoyances-cookies.txt', UBO_CDN + 'annoyances-cookies.txt'] },
  { file: 'ubo-quick-fixes.txt', urls: [UBO + 'quick-fixes.txt', UBO_CDN + 'quick-fixes.txt'] },
  { file: 'ubo-unbreak.txt', urls: [UBO + 'unbreak.txt', UBO_CDN + 'unbreak.txt'] }
];

module.exports = { SOURCES };
