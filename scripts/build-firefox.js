// Create the Firefox AMO upload archive from the normal generated build.
// Run `npm install` first. This keeps the Chrome build/source untouched.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FIREFOX = path.join(ROOT, 'dist-firefox');
const sourceManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/manifest.json'), 'utf8'));

const build = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-rules.js')], { cwd: ROOT, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);

fs.rmSync(FIREFOX, { recursive: true, force: true });
fs.cpSync(DIST, FIREFOX, { recursive: true });

const manifestPath = path.join(FIREFOX, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.background = { scripts: ['background.js'] };
delete manifest.minimum_chrome_version;
manifest.browser_specific_settings = {
  gecko: {
    id: '{8eef66e0-3d5f-4d72-8cb7-adf0aaa44879}',
    strict_min_version: '140.0',
    data_collection_permissions: { required: ['none'] }
  }
};
manifest.permissions = (manifest.permissions || []).filter((p) => p !== 'declarativeNetRequestFeedback');
// Keep the Firefox build within Firefox's 5,000 dynamic-rule limit:
// 4,000 downloaded domain rules + up to 1,000 user pause/allow rules.
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

const bgPath = path.join(FIREFOX, 'background.js');
let bg = fs.readFileSync(bgPath, 'utf8');
bg = bg.replace('const MAX_PAUSED_SITES = 2000;', 'const MAX_PAUSED_SITES = 1000;');
bg = bg.replace('const MAX_LIVE_RULES = 25_000;', 'const MAX_LIVE_RULES = 4_000;');
bg = bg.replace(
  "  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true }).catch(() => {});",
  "  if (chrome.declarativeNetRequest.setExtensionActionOptions) {\n    await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true }).catch(() => {});\n  }"
);
if (!bg.includes('const MAX_PAUSED_SITES = 1000;') || !bg.includes('const MAX_LIVE_RULES = 4_000;')) {
  throw new Error('Could not apply Firefox dynamic-rule limits; source changed.');
}
if (!bg.includes('if (chrome.declarativeNetRequest.setExtensionActionOptions)')) {
  throw new Error('Could not add Firefox feature check for setExtensionActionOptions.');
}
fs.writeFileSync(bgPath, bg);

const validator = spawnSync(process.execPath, [path.join(ROOT, 'scripts/validate-firefox.js')], { cwd: ROOT, stdio: 'inherit' });
if (validator.status !== 0) process.exit(validator.status || 1);

const version = sourceManifest.version;
const archive = path.join(ROOT, `WeBlock-Firefox-${version}.zip`);
fs.rmSync(archive, { force: true });
if (process.platform === 'win32') {
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${FIREFOX}\\*' -DestinationPath '${archive}'`], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-qr', archive, '.'], { cwd: FIREFOX, stdio: 'inherit' });
}
console.log(`Wrote ${archive}`);
