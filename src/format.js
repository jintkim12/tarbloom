// Keep terminal output and Markdown small enough for a pull request summary.
// The JSON report always includes every finding and file.
const findingLimit = 20;
const fileLimit = 10;
const number = new Intl.NumberFormat('en-US');
const bytes = n => n == null ? '—' : number.format(n) + ' B';
const delta = n => (n > 0 ? '+' : '') + number.format(n);

// Make invisible controls visible. Neutralize both GitHub Actions command
// prefixes with escapes that also round-trip through a JSON parser.
export function escapeControls(value) {
  return String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
      char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
    .replaceAll('##[', '\\u0023#[')
    .replace(/:(?=:)/g, '\\u003a');
}

function label(value) {
  const text = escapeControls(String(value).slice(0, 481));
  return text.length > 480 ? text.slice(0, 479) + '…' : text;
}

function code(value) {
  // Preserve code span and table boundaries even for hostile archive names.
  return '`' + label(value).replaceAll('`', '\\u0060').replaceAll('|', '\\u007c') + '`';
}

function prose(value) {
  return label(value).replace(/[\\`*_{}[\]()<>!#@|~&:]/g, '\\$&');
}

function summarize({ before, after, files, findings }) {
  const errors = findings.filter(f => f.severity === 'error').length;
  const warnings = findings.filter(f => f.severity === 'warning').length;
  const notes = findings.length - errors - warnings;
  const change = file => (file.after ?? 0) - (file.before ?? 0);
  const changed = files.filter(f => f.status !== 'unchanged');
  changed.sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)) ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    counts: [
      errors + (errors === 1 ? ' error' : ' errors'),
      warnings + (warnings === 1 ? ' warning' : ' warnings'),
      notes + (notes === 1 ? ' note' : ' notes')
    ].join(' · '),
    stats: [
      ['Compressed', bytes(before.compressedSize), bytes(after.compressedSize),
        delta(after.compressedSize - before.compressedSize) + ' B'],
      ['Unpacked', bytes(before.unpackedSize), bytes(after.unpackedSize),
        delta(after.unpackedSize - before.unpackedSize) + ' B'],
      ['Files', number.format(before.fileCount), number.format(after.fileCount),
        delta(after.fileCount - before.fileCount)]
    ],
    largest: changed.slice(0, fileLimit).map(f => [
      f.status, f.path, bytes(f.before), bytes(f.after), delta(change(f)) + ' B'
    ]),
    remainder: changed.length - Math.min(fileLimit, changed.length)
  };
}

function findingLines(findings, render) {
  const lines = findings.slice(0, findingLimit).map(render);
  if (!lines.length) lines.push('No findings.');
  if (findings.length > findingLimit) {
    lines.push('', (findings.length - findingLimit) + ' more findings in the JSON report.');
  }
  return lines;
}

export function markdown(report) {
  const { before, after, findings } = report;
  const { counts, stats, largest, remainder } = summarize(report);
  const lines = [
    '## Tarbloom · ' + code(before.name),
    '',
    code(before.version) + ' → ' + code(after.version) + ' · **' + counts + '**',
    '',
    '| Metric | Before | After | Change |',
    '| :--- | ---: | ---: | ---: |',
    ...stats.map(row => '| ' + row.join(' | ') + ' |'),
    '',
    '### Findings',
    '',
    ...findingLines(findings, f =>
      '- **' + prose(f.severity) + '** ' + code(f.code) + ' ' + prose(f.title) +
      (f.path ? ' · ' + code(f.path) : '') + '  \n  ' + prose(f.detail)),
    ''
  ];
  if (largest.length) {
    lines.push('### Largest file changes', '',
      '| Status | File | Before | After | Change |',
      '| :--- | :--- | ---: | ---: | ---: |',
      ...largest.map(([status, path, ...sizes]) =>
        '| ' + [prose(status), code(path), ...sizes].join(' | ') + ' |'));
    if (remainder) lines.push('', remainder + ' more file changes in the JSON report.');
  } else {
    lines.push('No file content changed.');
  }
  return lines.join('\n') + '\n';
}

export function plainText(report) {
  const { before, after, findings } = report;
  const { counts, stats, largest, remainder } = summarize(report);
  const lines = [
    'Tarbloom  ' + label(before.name) + '  ' + label(before.version) + ' → ' + label(after.version),
    counts,
    '',
    ...stats.map(([name, from, to, diff]) =>
      name.padEnd(12) + from.padStart(13) + ' → ' + to.padStart(13) + '  (' + diff + ')'),
    '',
    ...findingLines(findings, f =>
      '[' + label(f.severity).toUpperCase() + '] ' + label(f.code) + '  ' + label(f.title) +
      (f.path ? '  ' + label(f.path) : '') + '\n  ' + label(f.detail)),
    ''
  ];
  if (largest.length) {
    lines.push('Largest file changes', ...largest.map(([status, path, , , diff]) =>
      diff.padStart(14) + '  ' + label(status).padEnd(8) + ' ' + label(path)));
    if (remainder) lines.push(remainder + ' more file changes in the JSON report.');
  } else {
    lines.push('No file content changed.');
  }
  return lines.join('\n') + '\n';
}
