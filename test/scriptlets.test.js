'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LIB = fs.readFileSync(path.join(__dirname, '..', 'src', 'scriptlets.js'), 'utf8');

// needle() lives inside runScriptlets, so drive it through `nowoif`:
// window.open(url) returns null when the needle matches the url.
function matcher(text) {
  const window = { open: () => 'opened' };
  const ctx = vm.createContext({ window });
  vm.runInContext(`${LIB}\nrunScriptlets(${JSON.stringify([['nowoif', text]])});`, ctx);
  return (url) => window.open(url) === null;
}

test('needle: regex with flags matches case-insensitively', () => {
  const match = matcher('/foo/i');
  assert.equal(match('https://x.com/FOO'), true);
  assert.equal(match('https://x.com/bar'), false);
});

test('needle: plain text is a substring match', () => {
  const match = matcher('ads.');
  assert.equal(match('https://ads.example.com'), true);
  assert.equal(match('https://example.com'), false);
});

test('needle: invalid regex falls back to substring of the literal text', () => {
  const match = matcher('/(/');
  assert.equal(match('see /(/ here'), true);
  assert.equal(match('('), false);
});

test('needle: pattern longer than 200 chars is not compiled', () => {
  const long = `/${'a'.repeat(201)}/`;
  const match = matcher(long);
  assert.equal(match('a'.repeat(201)), false, 'not treated as a regex');
  assert.equal(match(`x${long}x`), true, 'falls back to substring');
  assert.equal(matcher(`/${'a'.repeat(200)}/`)('a'.repeat(200)), true, '200 chars still compiles');
});

test('needle: g flag does not make matching stateful', () => {
  const match = matcher('/foo/g');
  for (let i = 0; i < 4; i++) assert.equal(match('foo'), true);
});

test('needle: non-string input is coerced consistently', () => {
  assert.equal(matcher('/^12/')(123), true);
  assert.equal(matcher('undefined')(undefined), false, 'nowoif maps undefined to ""');
  assert.equal(matcher('/^$/')(undefined), true);
});

test('needle: empty needle matches everything', () => {
  assert.equal(matcher('')('anything'), true);
});

test('needle: matches beyond 2000 chars still work', () => {
  const input = `${'x'.repeat(5000)}needle`;
  assert.equal(matcher('/needle$/')(input), true);
  assert.equal(matcher('needle')(input), true);
});
