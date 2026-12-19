import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { readArchive } from '../src/archive.js';
import { compare } from '../src/compare.js';
import { markdown } from '../src/format.js';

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
    '\nreturn { readArchive, compare, markdown, samples }; })()').runInThisContext();
  const inputs = ['before', 'after'].map(side => read('examples/' + side + '.tgz'));
  assert.deepEqual(embedded.samples, inputs.map(buffer => buffer.toString('base64')));
  const report = compare(...await Promise.all(inputs.map(readArchive)));
  const actual = embedded.compare(...await Promise.all(inputs.map(embedded.readArchive)));
  assert.deepEqual(actual, report);
  assert.equal(embedded.markdown(actual), markdown(report));
  assert.deepEqual(actual.findings.map(f => f.code), ['missing-target', 'node-changed', 'export-removed']);
});
