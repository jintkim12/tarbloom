import assert from 'node:assert/strict';
import test from 'node:test';
import { compare } from '../src/compare.js';

function snapshot(manifest = {}, paths = []) {
  const files = paths.map(path => typeof path === 'string' ? { path, size: 1, sha256: 'a' } : path);
  return {
    manifest: { name: '@example/tools', version: '1.0.0', ...manifest },
    compressedSize: 42,
    unpackedSize: files.reduce((sum, f) => sum + f.size, 0),
    files,
  };
}
const codes = result => result.findings.map(f => f.code).sort();

test('reports file presence, zero sizes and same-length edits without exposing hashes', () => {
  const a = snapshot({}, ['z', 'c', { path: 'd', size: 0, sha256: 'a' }]);
  const b = snapshot({ version: '2' }, [{ path: 'c', size: 1, sha256: 'b' }, 'z', 'a']);
  const report = compare(a, b);
  assert.deepEqual(report.files, [
    { path: 'a', status: 'added', before: null, after: 1 },
    { path: 'c', status: 'changed', before: 1, after: 1 },
    { path: 'd', status: 'removed', before: 0, after: null },
    { path: 'z', status: 'unchanged', before: 1, after: 1 },
  ]);
  assert.deepEqual(report.after, {
    name: '@example/tools', version: '2', fileCount: 3, compressedSize: 42, unpackedSize: 3,
  });
  assert.deepEqual(report, JSON.parse(JSON.stringify(report)));
  assert.deepEqual(report.findings, []);
  assert.equal(a.files[0].path, 'z');
});

test('requires matching package names, including the scope', () => {
  assert.throws(() => compare(snapshot(), snapshot({ name: 'tools' })), /names must match/);
});

test('audits main, module, type aliases and both forms of bin', () => {
  const bad = snapshot({
    main: './index.cjs', module: './entry.js', types: './index.d.ts',
    typings: 'global.d.ts', bin: { tools: 'bin/cli', other: 'bin/run' },
  });
  const problems = compare(snapshot(), bad).findings;
  assert.equal(problems.length, 6);
  assert.ok(problems.every(f => f.severity === 'error' && f.code === 'missing-target'));
  assert.deepEqual(problems.map(f => f.path), [
    'index.cjs', 'entry.js', 'index.d.ts', 'global.d.ts', 'bin/cli', 'bin/run',
  ]);
  const one = compare(snapshot(), snapshot({ bin: './cmd' })).findings;
  assert.match(one[0].detail, /bin tools/);
});

test('allows common extension and index fallbacks for legacy fields but requires exact bin paths', () => {
  const b = snapshot({
    main: './out/', module: 'esm', typings: 'types', bin: 'esm',
  }, ['out/index.js', 'esm.js', 'types.d.ts']);
  const problems = compare(snapshot(), b).findings;
  assert.equal(problems.length, 1);
  assert.match(problems[0].detail, /bin tools/);
});

test('warns when an implicit index disappears without a replacement', () => {
  const a = snapshot({}, ['index.js']);
  assert.deepEqual(codes(compare(a, snapshot())), ['index-removed']);
  assert.deepEqual(codes(compare(a, snapshot({ main: 'lib' }, ['lib/index.js']))), []);
  assert.deepEqual(codes(compare(a, snapshot({}, ['index.json']))), []);
});

test('distinguishes new missing targets from pre-existing ones and ignores fixed targets', () => {
  const a = snapshot({ main: 'missing', module: 'fixed' });
  const b = snapshot({ main: './missing', module: 'fixed', types: 'new.d.ts' }, ['fixed']);
  const problems = compare(a, b).findings;
  assert.deepEqual(problems.map(f => [f.severity, f.path]), [['error', 'new.d.ts'], ['info', 'missing']]);
  assert.match(problems[1].detail, /baseline/);
});

test('matches equivalent bin forms and type aliases and identifies removals', () => {
  const paths = ['bin/cli', 'types.d.ts'];
  const a = snapshot({ bin: 'bin/cli', types: 'types.d.ts' }, paths);
  const b = snapshot({ bin: { tools: './bin/cli' }, typings: 'types.d.ts' }, paths);
  assert.deepEqual(codes(compare(a, b)), []);
  assert.deepEqual(codes(compare(a, snapshot())), ['bin-removed', 'types-removed']);
});

test('reports range, optional peer, module type and legacy field changes as review items', () => {
  const a = snapshot({
    main: 'a.js', module: 'a.mjs', type: 'commonjs', engines: { node: '>=18' },
    peerDependencies: { react: '^18', vue: '*', solid: '*' },
  }, ['a.js', 'a.mjs']);
  const b = snapshot({
    type: 'module', engines: { node: '>=20' },
    peerDependencies: { react: '^19', vue: '*', angular: '*' },
    peerDependenciesMeta: { vue: { optional: true } },
  });
  const report = compare(a, b);
  assert.ok(report.findings.every(f => f.severity === 'warning'));
  assert.deepEqual(codes(report), [
    'main-removed', 'module-removed', 'node-changed', 'peer-changed',
    'peer-changed', 'peer-changed', 'peer-changed', 'type-changed',
  ]);
  assert.match(report.findings.find(f => f.title.includes('vue')).detail, /optional/);
});

test('checks exact nested conditional targets without inferring extensions', () => {
  const exports = { '.': {
    node: { import: './lib/index', require: './lib/index.cjs' },
    browser: './web.js', types: './lib/index.d.ts', default: './lib/index.js',
  } };
  const a = snapshot({ exports }, ['lib/index', 'lib/index.cjs', 'web.js', 'lib/index.d.ts', 'lib/index.js']);
  const b = snapshot({ exports }, ['lib/index.cjs', 'lib/index.js', 'lib/index.d.ts']);
  const problems = compare(a, b).findings.filter(f => f.severity === 'error');
  assert.deepEqual(problems.map(f => f.path), ['lib/index', 'web.js']);
  assert.match(problems[0].detail, /node import/);
  assert.ok(!codes(compare(a, b)).includes('condition-removed'));
});

test('decodes URL target paths without including a query or a fragment', () => {
  const a = snapshot({ exports: './ui%20kit.js?module#entry' }, ['ui kit.js']);
  assert.deepEqual(codes(compare(a, a)), []);
  for (const target of ['./..%2fother.js', './%2e%2e/other.js', './invalid%zz', '../escape.js']) {
    const b = snapshot({ exports: target });
    assert.ok(codes(compare(a, b)).includes('invalid-export'));
  }
});

test('covers shorthand exports, explicit exclusions and export-map removal', () => {
  const a = snapshot({ exports: './root.js' }, ['root.js']);
  const b = snapshot({ exports: { '.': { default: './index.js' } } }, ['index.js']);
  assert.deepEqual(codes(compare(a, b)), []);
  assert.deepEqual(codes(compare(a, snapshot({ exports: { '.': null } }))), ['export-removed']);
  assert.deepEqual(codes(compare(a, snapshot())), ['exports-removed']);
  assert.deepEqual(codes(compare(snapshot(), b)), ['exports-added']);
});

test('distinguishes losing a mode from a repointed default that still covers it', () => {
  const a = snapshot({ exports: { node: { import: './a.js', require: './a.cjs' } } }, ['a.js', 'a.cjs']);
  const b = snapshot({ exports: { import: './a.js' } }, ['a.js']);
  const report = compare(a, b);
  assert.deepEqual(codes(report), ['condition-removed']);
  assert.match(report.findings[0].detail, /require/);
  assert.deepEqual(codes(compare(a, snapshot({ exports: './a.js' }, ['a.js']))), []);
});

test('continues past null alternatives without losing import or require', () => {
  const base = snapshot({ exports: './ok.js' }, ['ok.js']);
  for (const exports of [[null, './ok.js'], [{ import: null, require: [null] }, './ok.js']]) {
    assert.deepEqual(compare(base, snapshot({ exports }, ['ok.js'])).findings, []);
  }
});

test('a null condition blocks its sibling default but permits an outer fallback', () => {
  const base = snapshot({ exports: './ok.js' }, ['ok.js']);
  const rule = { require: null, default: './ok.js' };
  const result = compare(base, snapshot({ exports: rule }, ['ok.js']));
  assert.deepEqual(codes(result), ['condition-removed']);
  assert.match(result.findings[0].detail, /for require under/);
  const replacement = snapshot({ exports: [rule, './other.js'] }, ['ok.js', 'other.js']);
  assert.deepEqual(compare(base, replacement).findings, []);
});

test('does not demand unused fallback array members', () => {
  const a = snapshot({ exports: ['./exists.js', './fallback.js'] }, ['exists.js']);
  assert.deepEqual(codes(compare(a, a)), []);
  const b = snapshot({ exports: ['./missing.js', './exists.js'] }, ['exists.js']);
  assert.ok(compare(a, b).findings.some(f => f.path === 'missing.js' && f.severity === 'error'));
  const c = snapshot({ exports: [{ browser: './exists.js' }, './missing.js'] }, ['exists.js']);
  assert.ok(compare(a, c).findings.some(f => f.path === 'missing.js' && f.severity === 'error'));
  const d = snapshot({ exports: { default: './exists.js', import: './ignored.js' } }, ['exists.js']);
  assert.deepEqual(codes(compare(a, d)), []);
});

test('finds lost nested wildcard subpaths, respecting null rules and explicit replacements', () => {
  const exports = { './*.js': './lib/*.js', './internal/*': null, './secret.js': null };
  const a = snapshot({ exports }, [
    'lib/ui/a.js', 'lib/internal/a.js', 'lib/secret.js', 'lib/ui/b.js', 'lib/saved.js',
  ]);
  const b = snapshot({ exports: { ...exports, './saved.js': './new.js' } }, ['lib/ui/b.js', 'new.js']);
  const report = compare(a, b);
  assert.deepEqual(codes(report), ['export-removed']);
  assert.match(report.findings[0].title, /\.\/ui\/a\.js/);
  assert.equal(report.findings[0].path, 'lib/ui/a.js');
});

test('matches repeated target stars literally, excludes bundled dependencies and handles $ in names', () => {
  const exports = { './*': './lib/*/*.js' };
  const a = snapshot({ exports }, ['lib/x/y.js', 'lib/a/a.js', 'lib/$&/$&.js', 'lib/node_modules/node_modules.js']);
  const b = snapshot({ exports }, ['lib/a/a.js']);
  const report = compare(a, b);
  assert.deepEqual(codes(report), ['export-removed']);
  assert.ok(report.findings[0].title.endsWith('./$&'));
});

test('identifies a partial wildcard condition loss and a fully unmatched pattern', () => {
  const exports = { './*': { require: './cjs/*.cjs', import: './esm/*.js' } };
  const a = snapshot({ exports }, ['cjs/a.cjs', 'esm/a.js', 'cjs/b.cjs', 'esm/b.js']);
  const b = snapshot({ exports }, ['esm/a.js', 'cjs/b.cjs', 'esm/b.js']);
  const report = compare(a, b);
  assert.deepEqual(codes(report), ['condition-removed']);
  assert.match(report.findings[0].detail, /require.*\.\/a/);
  assert.ok(codes(compare(a, snapshot({ exports }))).includes('empty-pattern'));
});

test('understands a wildcard with a constant target covering an existing explicit path', () => {
  const a = snapshot({ exports: { './feature': './feature.js' } }, ['feature.js']);
  const b = snapshot({ exports: { './*': './fallback.js' } }, ['fallback.js']);
  assert.deepEqual(codes(compare(a, b)), []);
});

test('prioritizes longer wildcard trailers when prefixes tie', () => {
  const a = snapshot({ exports: { './*': './lib/*', './*.js': null } }, ['lib/hidden.js', 'lib/ok.json']);
  const b = snapshot({ exports: { './*': './lib/*' } }, ['lib/ok.json']);
  assert.deepEqual(codes(compare(a, b)), []);
  const c = snapshot({ exports: { './*': './lib/*' } }, ['lib/hidden.js', 'lib/ok.json']);
  assert.deepEqual(codes(compare(c, a)), ['export-removed']);
});

test('handles arbitrary JSON property names and warns on unsupported export targets', () => {
  const manifest = JSON.parse('{"exports":{"./__proto__":"./ok.js","./other":false},"bin":{"constructor":"ok.js"}}');
  const report = compare(snapshot(), snapshot(manifest, ['ok.js']));
  assert.deepEqual(codes(report), ['exports-added', 'invalid-export']);
});

test('rejects pathological export nesting or expansion before generating huge reports', () => {
  let exports = './foo.js';
  for (let i = 0; i < 30; i++) exports = { node: exports };
  assert.throws(() => compare(snapshot(), snapshot({ exports })), /nested too deeply/);
  const huge = { ['./' + 'a'.repeat(10_000) + '/*']: './*.js' };
  const files = Array.from({ length: 1000 }, (_, i) => i + '.js');
  assert.throws(() => compare(snapshot(), snapshot({ exports: huge }, files)), /comparison limit/);
});
