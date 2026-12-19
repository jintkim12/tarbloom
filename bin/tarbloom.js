#!/usr/bin/env node
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { readArchive, MAX_COMPRESSED_BYTES } from '../src/archive.js';
import { compare } from '../src/compare.js';
import { escapeControls, markdown, plainText } from '../src/format.js';

const help = `Tarbloom compares two local npm tarballs without installing them.

Usage
  tarbloom <before.tgz> <after.tgz> [options]

Options
  --format text|json|markdown     Report to stdout (default text)
  --fail-on error|warning|never  Minimum severity for failure (default error)
  --max-growth N                 Fail if unpacked size grows by more than N bytes
  -h, --help                     Show this help
  -v, --version                  Show the installed version

Examples
  tarbloom v1.tgz v2.tgz --format markdown --fail-on warning
  tarbloom v1.tgz v2.tgz --format json --fail-on never --max-growth 8192

Exit codes
  0  Checks passed
  1  Severity threshold reached or growth budget exceeded
  2  Invalid options or input

The growth budget applies independently of --fail-on. Use -- before
filenames starting with a dash. JSON includes all findings and file changes.
`;

async function inspect(path) {
  // Keep the read bounded even if a file changes between stat and read.
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error('Expected a regular file.');
    const { size } = info;
    if (size > MAX_COMPRESSED_BYTES) {
      throw new Error('Compressed size exceeds ' + MAX_COMPRESSED_BYTES + ' bytes.');
    }
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new Error('File changed while reading. Try again.');
    return await readArchive(buffer.subarray(0, size));
  } catch (error) {
    throw new Error(path + ' — ' + error.message, { cause: error });
  } finally {
    await file.close();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'error' },
      'max-growth': { type: 'string' }
    }
  });
  if (values.help) return void process.stdout.write(help);
  if (values.version) {
    const manifest = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    return void process.stdout.write(JSON.parse(manifest).version + '\n');
  }
  if (positionals.length !== 2) throw new Error('Expected two local tarballs, before and after.');
  if (!['text', 'json', 'markdown'].includes(values.format)) {
    throw new Error('--format must be text, json or markdown.');
  }
  const threshold = values['fail-on'];
  if (!['error', 'warning', 'never'].includes(threshold)) {
    throw new Error('--fail-on must be error, warning or never.');
  }
  const budget = values['max-growth'];
  if (budget !== undefined && (!/^\d+$/.test(budget) || !Number.isSafeInteger(Number(budget)))) {
    throw new Error('--max-growth requires a non-negative integer byte count.');
  }

  const before = await inspect(positionals[0]);
  const after = await inspect(positionals[1]);
  const report = compare(before, after);
  const growth = report.after.unpackedSize - report.before.unpackedSize;
  const failed = threshold !== 'never' && report.findings.some(f =>
    f.severity === 'error' || (threshold === 'warning' && f.severity === 'warning'));
  const overBudget = budget !== undefined && growth > Number(budget);

  const output = values.format === 'json' ? escapeControls(JSON.stringify(report)) + '\n'
    : values.format === 'markdown' ? markdown(report) : plainText(report);
  process.stdout.write(output);
  if (overBudget) {
    process.stderr.write('tarbloom: unpacked growth of ' + growth + ' bytes exceeds the ' +
      budget + ' byte budget.\n');
  }
  if (failed || overBudget) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write('tarbloom: ' + escapeControls(error.message) + '\nTry tarbloom --help for usage.\n');
  process.exitCode = 2;
});
