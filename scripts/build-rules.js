'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { convertFilter } = require('@eyeo/abp2dnr');
const { SOURCES } = require('./lib/sources');
const { buildCosmeticData } = require('./lib/cosmetic');
const TRACKING_PARAMS = require('./lib/params');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const LISTS = path.join(ROOT, 'filter-lists');
const DIST = path.join(ROOT, 'dist');

// Chrome promises every extension 30,000 enabled static rules and lets all
// extensions share a larger global pool on top of that. The first 30k rules go
// in rulesets that are on by default; the rest ship disabled and background.js
// turns them on as far as the pool allows.
const GUARANTEED = 30_000;
const PER_RULESET = 5_000;
const MAX_RULES = 200_000;
const RESERVED_RULES = 1; // Tracking-parameter redirect added after list conversion.
const MAX_REGEX = 1_000;

const stable = (value) => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v);

function usable(rule) {
  if (!rule || typeof rule !== 'object' || !rule.action || !rule.condition) return false;
  const type = rule.action.type;
  if (type === 'redirect') return Boolean(rule.action.redirect?.transform);
  return ['block', 'allow', 'allowAllRequests', 'upgradeScheme'].includes(type);
}

async function ensureLists() {
  const missing = SOURCES.filter((s) => !s.local && !s.optional).filter((s) => {
    try { return require('node:fs').statSync(path.join(LISTS, s.file)).size < 100; } catch { return true; }
  });
  if (!missing.length) return;
  console.log(`Fetching missing lists: ${missing.map((s) => s.file).join(', ')}`);
  const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch-lists.js')], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error('Could not download the filter lists. Run "npm run fetch:lists" and retry.');
}

async function readLists() {
  const out = [];
  for (const source of SOURCES) {
    let text;
    try {
      text = await fs.readFile(path.join(LISTS, source.file), 'utf8');
    } catch {
      if (source.optional) { console.log(`  (skipping ${source.file}, not downloaded)`); continue; }
      throw new Error(`Missing ${source.file}`);
    }
    out.push({ file: source.file, lines: text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()) });
  }
  return out;
}

const isNetworkLine = (l) => l && !l.startsWith('!') && !l.startsWith('[') && !/#[@?%$]?#/.test(l);

async function compileNetwork(lists) {
  const seen = new Set();
  const buckets = { allow: [], domain: [], other: [] };
  let regexCount = 0;
  let failed = 0;
  let total = 0;

  for (const { file, lines } of lists) {
    let added = 0;
    for (const line of lines) {
      if (!isNetworkLine(line)) continue;
      let rules;
      try { rules = await convertFilter(line); } catch { failed++; continue; }
      if (!Array.isArray(rules)) continue;
      for (const rule of rules) {
        if (!usable(rule)) continue;
        const copy = { ...rule };
        delete copy.id;
        if (copy.condition.regexFilter) {
          if (regexCount >= MAX_REGEX) continue;
        }
        const key = stable(copy);
        if (seen.has(key)) continue;
        if (total >= MAX_RULES - RESERVED_RULES) continue;
        seen.add(key);
        if (copy.condition.regexFilter) regexCount++;
        const kind = copy.action.type === 'allow' || copy.action.type === 'allowAllRequests' ? 'allow'
          : /^\|\|[a-z0-9.-]+\^?$/i.test(line) ? 'domain' : 'other';
        buckets[kind].push(copy);
        added++;
        total++;
      }
    }
    console.log(`  ${file}: ${added.toLocaleString()} rules`);
  }

  // Exceptions first so they are always switched on, then plain ad/tracker
  // domains (the cheapest, highest-value rules), then everything else.
  const rules = [...buckets.allow, ...buckets.domain, ...buckets.other];
  rules.unshift({
    priority: 1,
    action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: TRACKING_PARAMS } } } },
    condition: { resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'ping', 'other'] }
  });
  return { rules, failed, regexCount, allow: buckets.allow.length };
}

async function main() {
  await ensureLists();
  const lists = await readLists();

  await fs.rm(DIST, { recursive: true, force: true });
  await fs.cp(SRC, DIST, { recursive: true });

  console.log('Network rules');
  const net = await compileNetwork(lists);
  if (net.rules.length < 100) throw new Error('Almost no network rules compiled; is @eyeo/abp2dnr installed?');

  const resources = [];
  const counts = [];
  let id = 1;
  for (let i = 0, n = 1; i < net.rules.length; i += PER_RULESET, n++) {
    const chunk = net.rules.slice(i, i + PER_RULESET).map((r) => ({ ...r, id: id++ }));
    const name = `rules-${String(n).padStart(2, '0')}.json`;
    await fs.writeFile(path.join(DIST, name), JSON.stringify(chunk));
    resources.push({ id: `r${String(n).padStart(2, '0')}`, enabled: i < GUARANTEED, path: name });
    counts.push(chunk.length);
  }
  if (resources.length > 100) throw new Error('More than 100 static rulesets.');

  console.log('Cosmetic filters');
  const { data, stats } = buildCosmeticData(lists.flatMap((l) => l.lines));
  data.version = 2;
  const scriptletTable = data.scriptlets;
  delete data.scriptlets;
  await fs.writeFile(path.join(DIST, 'cosmetic.json'), JSON.stringify(data));

  // Scriptlets must run before the page's own scripts, so they ship as one
  // content script with the lookup table inside it.
  const lib = await fs.readFile(path.join(SRC, 'scriptlets.js'), 'utf8');
  const template = await fs.readFile(path.join(ROOT, 'scripts', 'runner.tpl.js'), 'utf8');
  const runner = template
    .replace('/*__LIB__*/', () => lib)
    .replace('/*__DATA__*/', () => JSON.stringify(scriptletTable));
  await fs.writeFile(path.join(DIST, 'runner.js'), runner);
  await fs.rm(path.join(DIST, 'scriptlets.js'));

  const manifestPath = path.join(DIST, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.declarative_net_request = { rule_resources: resources };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const info = {
    version: manifest.version,
    builtAt: new Date().toISOString(),
    lists: lists.map((l) => l.file),
    networkRules: net.rules.length,
    exceptionRules: net.allow,
    regexRules: net.regexCount,
    rulesets: resources.length,
    enabledByDefault: resources.filter((r) => r.enabled).length,
    rulesetSizes: counts,
    cosmetic: stats,
    converterErrors: net.failed
  };
  await fs.writeFile(path.join(DIST, 'build-info.json'), JSON.stringify(info, null, 2) + '\n');

  console.log(`\nBuilt ${net.rules.length.toLocaleString()} network rules in ${resources.length} rulesets`);
  console.log(`Cosmetic: ${stats.generic} generic, ${stats.specific} site-specific, ${stats.procedural} procedural, ${stats.scriptlets} scriptlets`);
}

main().catch((e) => { console.error(`\nBuild failed: ${e.stack || e.message}`); process.exitCode = 1; });
