// Firefox-specific checks for the generated WeBlock package.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const DIST = path.resolve(__dirname, '../dist-firefox');
const read = (f) => fs.readFileSync(path.join(DIST, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
function assert(ok, message) { if (!ok) throw new Error(message); }
assert(manifest.manifest_version === 3, 'Expected Manifest V3');
assert(manifest.background?.scripts?.includes('background.js'), 'Firefox background scripts missing');
assert(!manifest.background?.service_worker, 'Firefox package should not use a service worker');
assert(manifest.browser_specific_settings?.gecko?.id === '{8eef66e0-3d5f-4d72-8cb7-adf0aaa44879}', 'Gecko add-on ID missing');
assert(manifest.browser_specific_settings.gecko.strict_min_version === '140.0', 'Expected Firefox 140 minimum');
assert(JSON.stringify(manifest.browser_specific_settings.gecko.data_collection_permissions) === JSON.stringify({ required: ['none'] }), 'Data collection declaration must say none');
assert(!(manifest.permissions || []).includes('declarativeNetRequestFeedback'), 'Unneeded feedback permission remains');
const sets = manifest.declarative_net_request?.rule_resources || [];
assert(sets.length > 0 && sets.length <= 50, `Firefox supports at most 50 static rulesets; got ${sets.length}`);
assert(sets.filter((x) => x.enabled).length <= 10, 'Too many enabled static rulesets for Firefox');
let count = 0;
for (const set of sets) {
  const rules = JSON.parse(read(set.path));
  assert(Array.isArray(rules) && rules.length <= 5000, `Invalid or oversized ruleset ${set.path}`);
  count += rules.length;
}
assert(count <= 200000, `Unexpected total static rule count: ${count}`);
const bg = read('background.js');
assert(bg.includes('const MAX_PAUSED_SITES = 1000;'), 'Pause-site cap must be 1,000');
assert(bg.includes('const MAX_LIVE_RULES = 4_000;'), 'Live dynamic-rule cap must be 4,000');
assert(bg.includes('if (chrome.declarativeNetRequest.setExtensionActionOptions)'), 'Missing Firefox API feature check');
for (const icon of Object.values(manifest.icons || {})) assert(fs.existsSync(path.join(DIST, icon)), `Missing icon ${icon}`);
for (const entry of manifest.content_scripts || []) for (const file of entry.js || []) assert(fs.existsSync(path.join(DIST, file)), `Missing content script ${file}`);
assert(fs.existsSync(path.join(DIST, manifest.action.default_popup)), 'Popup file missing');
for (const file of ['runner.js', 'youtube.js', 'picker.js', 'cosmetic.json', 'build-info.json']) assert(fs.existsSync(path.join(DIST, file)), `Missing generated file ${file}`);
console.log(`Firefox package checks passed: ${count.toLocaleString()} static rules across ${sets.length} rulesets.`);
