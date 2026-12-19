import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { readArchive } from '../src/archive.js';
import { compare } from '../src/compare.js';
import { markdown } from '../src/format.js';

test('the browser and README run the same pinned CLI source', () => {
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  const command = read('web/index.html').match(/<pre class="command">([^<]+)<\/pre>/)[1];
  const prefix = command.split(' before.tgz')[0];
  assert.match(prefix, /^npx --yes --ignore-scripts https:\/\/github\.com\/jintkim12\/tarbloom\/archive\/[0-9a-f]{40}\.tar\.gz$/);
  const readme = read('README.md');
  assert.ok(readme.includes(prefix + ' chalk-4.1.2.tgz chalk-5.0.0.tgz --format markdown'));
  assert.ok(readme.split('## Use in CI')[1].includes(prefix));
});

test('UI controls and SVG symbols have unique IDs and all references resolve', () => {
  const source = name => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
  const html = source('index.html');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const known = new Set(ids);
  assert.equal(known.size, ids.length, 'An ID is shared by multiple elements');
  for (const [, id] of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(known.has(id), id);
  for (const [, id] of source('app.js').matchAll(/\bel\('([^']+)'\)/g)) assert.ok(known.has(id), id);
});

test('offline page permits its own code and reproduces the CLI demo', async () => {
  await import('../scripts/build.js');
  const read = path => readFileSync(new URL('../' + path, import.meta.url));
  const page = read('dist/index.html').toString();
  const code = page.match(/<script>([\s\S]+)<\/script>/)[1];
  const hash = createHash('sha256').update(code).digest('base64');
  assert.ok(page.includes("script-src 'sha256-" + hash + "'"));
  assert.ok(page.includes("connect-src 'none'"));
  assert.doesNotMatch(page, /<(?:script|img)\s+src=|<link rel="stylesheet"/);
  const ui = read('web/app.js').toString().replaceAll('\r\n', '\n');
  assert.ok(code.endsWith(ui));
  const core = code.slice(0, -ui.length);
  const embedded = new Script('(() => {\n' + core +
    '\nreturn { readArchive, compare, markdown, samples, chalkSnapshots }; })()').runInThisContext();
  const chalk = embedded.compare(...embedded.chalkSnapshots);
  assert.deepEqual(chalk.findings.map(f => f.code),
    ['main-removed', 'type-changed', 'node-changed', 'exports-added']);
  assert.ok(chalk.findings.every(f => f.severity === 'warning'));
  assert.equal(chalk.after.unpackedSize - chalk.before.unpackedSize, 6259);
  assert.deepEqual(embedded.chalkSnapshots, JSON.parse(read('examples/chalk.json')));
  const inputs = ['before', 'after'].map(side => read('examples/' + side + '.tgz'));
  assert.deepEqual(embedded.samples, inputs.map(buffer => buffer.toString('base64')));
  const report = compare(...await Promise.all(inputs.map(readArchive)));
  const actual = embedded.compare(...await Promise.all(inputs.map(embedded.readArchive)));
  assert.deepEqual(actual, report);
  assert.equal(embedded.markdown(actual), markdown(report));
  assert.deepEqual(actual.findings.map(f => f.code), ['missing-target', 'node-changed', 'export-removed']);
});
