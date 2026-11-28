'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'filter-lists');
const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

const { SOURCES } = require('./lib/sources');
const REMOTE = SOURCES.filter((source) => !source.local);

async function download(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'WeBlock-FilterListBuilder/2.0',
      Accept: 'text/plain, */*;q=0.8'
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow'
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }

  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_BYTES) {
    throw new Error(`Response is too large (${declaredLength} bytes)`);
  }

  const text = await response.text();
  const size = Buffer.byteLength(text, 'utf8');
  if (size > MAX_BYTES) {
    throw new Error(`Response is too large (${size} bytes)`);
  }

  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim() + '\n';
  const meaningfulLines = normalized
    .split('\n')
    .filter((line) => line.trim() && !line.trim().startsWith('!') && !line.trim().startsWith('['));

  if (size < 500 || meaningfulLines.length < 5) {
    throw new Error(`Response did not look like a filter list (${size} bytes)`);
  }

  return normalized;
}

async function fetchSource(source) {
  const errors = [];

  for (const url of source.urls) {
    try {
      process.stdout.write(`Fetching ${source.file} from ${url} ... `);
      const content = await download(url);
      const destination = path.join(OUTPUT_DIR, source.file);
      const temporary = `${destination}.tmp`;
      await fs.writeFile(temporary, content, 'utf8');
      await fs.rename(temporary, destination);
      console.log(`${Buffer.byteLength(content, 'utf8').toLocaleString()} bytes`);
      return;
    } catch (error) {
      errors.push(`${url}: ${error.message}`);
      console.log(`failed (${error.message})`);
    }
  }

  throw new Error(`Could not update ${source.file}. Tried all mirrors:\n${errors.join('\n')}`);
}

async function main() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const results = await Promise.allSettled(REMOTE.map(fetchSource));
  let hardFailures = 0;
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') return;
    const source = REMOTE[i];
    console.error(`\n${result.reason.message}`);
    if (source.optional) console.error(`(${source.file} is optional, carrying on)`);
    else hardFailures += 1;
  });

  if (hardFailures) {
    throw new Error(`${hardFailures} required list(s) failed to download. Existing copies were left in place.`);
  }
  console.log(`\nUpdated ${results.filter((r) => r.status === 'fulfilled').length} of ${REMOTE.length} lists.`);
}

main().catch((error) => {
  console.error(`\nFilter-list update failed: ${error.message}`);
  process.exitCode = 1;
});
