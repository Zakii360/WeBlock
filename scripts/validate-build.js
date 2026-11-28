'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIST = path.resolve(__dirname, '..', 'dist');

function assert(cond, msg) { if (!cond) throw new Error(msg); }
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(DIST, rel), 'utf8'));
const exists = (rel) => assert(fs.existsSync(path.join(DIST, rel)), `Missing file: ${rel}`);

const manifest = readJson('manifest.json');
assert(manifest.manifest_version === 3, 'Manifest must be V3.');

for (const icon of Object.values(manifest.icons || {})) exists(icon);
exists(manifest.background.service_worker);
exists(manifest.action.default_popup);
for (const group of manifest.content_scripts || []) for (const js of group.js || []) exists(js);
for (const f of ['runner.js', 'youtube.js', 'picker.js', 'cosmetic.json', 'build-info.json', 'popup/popup.js', 'popup/popup.css']) exists(f);

const sets = manifest.declarative_net_request.rule_resources;
assert(sets.length > 0 && sets.length <= 100, `Bad ruleset count: ${sets.length}`);
assert(sets.filter((s) => s.enabled).length <= 50, 'More than 50 rulesets enabled by default.');

let total = 0;
let enabled = 0;
let regex = 0;
const info = readJson('build-info.json');
sets.forEach((set, i) => {
  exists(set.path);
  const rules = readJson(set.path);
  assert(Array.isArray(rules) && rules.length <= 5000, `${set.path}: bad rule array`);
  assert(rules.length === info.rulesetSizes[i], `${set.path}: size does not match build-info.json`);
  const ids = new Set();
  for (const r of rules) {
    assert(Number.isInteger(r.id) && r.id > 0 && !ids.has(r.id), `${set.path}: bad or duplicate id ${r.id}`);
    ids.add(r.id);
    assert(Number.isInteger(r.priority) && r.priority >= 1, `${set.path}: bad priority`);
    assert(r.action?.type && r.condition, `${set.path}: incomplete rule ${r.id}`);
    if (r.condition.regexFilter) regex++;
  }
  total += rules.length;
  if (set.enabled) enabled += rules.length;
});
assert(enabled <= 30_000, `Enabled-by-default rules (${enabled}) exceed Chrome's guaranteed 30,000.`);
assert(regex <= 1000, `Too many regex rules (${regex}); Chrome allows 1,000.`);
assert(total === info.networkRules, 'build-info.json rule count does not match.');
assert(total > 1000, `Suspiciously few network rules (${total}).`);

const cosmetic = readJson('cosmetic.json');
assert(Array.isArray(cosmetic.generic) && cosmetic.generic.length > 100, 'Too few generic cosmetic selectors.');
assert(!JSON.stringify(cosmetic.generic).includes('{'), 'A generic selector contains "{".');
const runner = fs.readFileSync(path.join(DIST, 'runner.js'), 'utf8');
assert(!runner.includes('/*__'), 'runner.js still has an unfilled placeholder.');

console.log('Build looks good.');
console.log(`  ${total.toLocaleString()} network rules in ${sets.length} rulesets (${enabled.toLocaleString()} on by default)`);
console.log(`  ${cosmetic.generic.length.toLocaleString()} generic selectors, ${Object.keys(cosmetic.specific).length.toLocaleString()} sites with their own`);
