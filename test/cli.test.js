import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { escapeControls, markdown, plainText } from '../src/format.js';

const cwd = new URL('../', import.meta.url);
const before = 'examples/before.tgz';
const after = 'examples/after.tgz';

function cli(...args) {
  const result = spawnSync(process.execPath, ['bin/tarbloom.js', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 15_000,
  });
  assert.ifError(result.error);
  return result;
}

test('help and version work without any archives', () => {
  const help = cli('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--max-growth/);
  const { version } = JSON.parse(readFileSync(new URL('package.json', cwd)));
  const result = cli('-v');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), version);
});

test('identical archives pass even with zero growth allowed', () => {
  const result = cli('--fail-on=warning', '--max-growth', '0', '--', before, before);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /No file content changed/);
});

test('a new packaging error fails by default and still emits a full report', () => {
  const result = cli(before, after, '--format', 'json');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.ok(report.findings.some(f => f.severity === 'error'));
  assert.ok(report.files.length >= report.after.fileCount);
  const review = cli(before, after, '--format=markdown', '--fail-on=never');
  assert.equal(review.status, 0, review.stderr);
  assert.equal(review.stdout, markdown(report));
  assert.match(review.stdout, /### Largest file changes/);
  assert.equal(cli(before, after, '--fail-on', 'warning').status, 1);
});

test('warnings only fail the check when the warning threshold is requested', () => {
  const result = cli(after, before);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\[WARNING\]/);
  assert.equal(cli(after, before, '--fail-on=warning').status, 1);
});

test('the growth limit is inclusive and independent of the severity threshold', () => {
  const args = [before, after, '--fail-on=never', '--format=json'];
  const baseline = cli(...args);
  assert.equal(baseline.status, 0, baseline.stderr);
  const report = JSON.parse(baseline.stdout);
  const growth = report.after.unpackedSize - report.before.unpackedSize;
  assert.ok(growth > 0);
  assert.equal(cli(...args, '--max-growth', String(growth)).status, 0);
  const result = cli(...args, '--max-growth', String(growth - 1));
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout), report);
  assert.match(result.stderr, /exceeds/);
});

test('bad options and unreadable archives exit 2 without polluting stdout', () => {
  for (const args of [
    [], [before, after, '--unknown'], [before, after, '--format=html'],
    [before, after, '--fail-on=info'], [before, after, '--max-growth=-1'],
    [before, after, '--max-growth=1.2'], [before, after, '--max-growth=9007199254740992'],
    ['package.json', before], ['examples', before], ['not-a-file.tgz', after],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 2, String(args));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /tarbloom:/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  }
});

test('untrusted output cannot add commands, rows or Markdown links', () => {
  const value = 'x\u001b[2J\u009b\u202ey\n##[error]x\r\n::error::x`|[read](https://example.com)';
  const pkg = { name: value, version: '1', compressedSize: 1, unpackedSize: 2, fileCount: 1 };
  const report = {
    before: pkg, after: pkg,
    findings: [{ severity: 'warning', code: 'peer-changed', title: value, path: value, detail: '::warning::' + value }],
    files: [{ path: value, status: 'changed', before: 2, after: 2 }],
  };
  const md = markdown(report);
  const json = escapeControls(JSON.stringify(report));
  for (const output of [md, plainText(report), json]) {
    assert.doesNotMatch(output, /[\u001b\u009b\u202e\r]|##\[|^\s*::/m);
  }
  assert.deepEqual(JSON.parse(json), report);
  assert.doesNotMatch(md, /`\|\[/);
  assert.equal(md.split('\n').filter(line => line.startsWith('| changed')).length, 1);
  assert.match(md, /\\\[read\\\]/);
});

test('summary ranks by absolute byte change without mutating the report', () => {
  const pkg = { name: 'tool', version: '1', compressedSize: 1, unpackedSize: 2, fileCount: 14 };
  const report = {
    before: pkg, after: pkg,
    findings: Array.from({ length: 25 }, () => ({
      severity: 'info', code: 'baseline', title: 'Existing issue', detail: 'Known problem',
    })),
    files: Array.from({ length: 14 }, (_, i) => ({
      path: 'file-' + i + '.js', status: 'removed', before: i, after: null,
    })),
  };
  const original = structuredClone(report);
  for (const output of [markdown(report), plainText(report)]) {
    assert.match(output, /5 more findings/);
    assert.match(output, /4 more file changes/);
    assert.ok(output.indexOf('file-13.js') < output.indexOf('file-12.js'));
    assert.doesNotMatch(output, /file-0\.js/);
  }
  assert.deepEqual(report, original);
});
