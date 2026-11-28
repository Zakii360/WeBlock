'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLine, parseProcedural, splitArgs, buildCosmeticData } = require('../scripts/lib/cosmetic');

test('generic and site hide rules', () => {
  assert.equal(parseLine('##.ad').type, 'hide');
  const r = parseLine('a.com,b.org##.x');
  assert.deepEqual(r.include, ['a.com', 'b.org']);
});

test('attribute selectors with ^ and > combinators survive', () => {
  assert.equal(parseLine('##a[href^="https://ads."]').selector, 'a[href^="https://ads."]');
  assert.equal(parseLine('a.com##div:has(> p)').selector, 'div:has(> p)');
});

test('exceptions and negated domains', () => {
  assert.equal(parseLine('a.com#@#.ad').type, 'exception');
  const r = parseLine('~a.com##.x');
  assert.deepEqual(r.exclude, ['a.com']);
  assert.equal(r.include.length, 0);
});

test('procedural filters are split into ops', () => {
  const r = parseProcedural('div.card:has-text(/Sponsored (post|ad)/i):upward(2)');
  assert.equal(r.base, 'div.card');
  assert.deepEqual(r.ops, [['has-text', '/Sponsored (post|ad)/i'], ['upward', '2']]);
  assert.equal(parseLine('##div:has-text(x)'), null, 'procedural without a domain is rejected');
});

test('scriptlets: aliases, escaped commas, domain required', () => {
  assert.deepEqual(parseLine('a.com##+js(set-constant, foo.bar, true)').scriptlet, ['set', 'foo.bar', 'true']);
  assert.deepEqual(splitArgs('aopr, x\\, y'), ['aopr', 'x, y']);
  assert.equal(parseLine('##+js(set, a, b)'), null);
});

test('things Chrome cannot do are dropped', () => {
  assert.equal(parseLine('a.com##.x:-abp-has(.y)'), null);
  assert.equal(parseLine('a.com##^script:has-text(x)'), null);
  assert.equal(parseLine('a.com##.x{color:red}'), null);
});

test('buildCosmeticData folds everything into lookup tables', () => {
  const { data, stats } = buildCosmeticData([
    '##.g', '##.g', 'a.com##.s', '~b.com##.e', 'a.com#@#.g', 'a.com##+js(nostif, x)', 'a.com##p:has-text(y)'
  ]);
  assert.deepEqual(data.generic, ['.g', '.e']);
  assert.deepEqual(data.specific['a.com'], ['.s']);
  assert.deepEqual(data.exceptions['a.com'], ['.g']);
  assert.deepEqual(data.exceptions['b.com'], ['.e']);
  assert.equal(data.scriptlets['a.com'][0][0], 'nostif');
  assert.equal(stats.procedural, 1);
});
