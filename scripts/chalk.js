// Store only the metadata needed to replay this comparison without a network.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readArchive } from '../src/archive.js';
import { compare } from '../src/compare.js';

const dir = process.argv[2];
if (!dir) throw new Error('Usage: node scripts/chalk.js <directory containing both Chalk tarballs>');
const snapshots = [];
const originals = [];
for (const version of ['4.1.2', '5.0.0']) {
  const filename = 'chalk-' + version + '.tgz';
  const pkg = await readArchive(await readFile(join(dir, filename)));
  assert.equal(pkg.manifest.name, 'chalk');
  assert.equal(pkg.manifest.version, version);
  originals.push(pkg);
  const { name, main, type, exports, types, engines } = pkg.manifest;
  snapshots.push({ ...pkg, filename, manifest: { name, version, main, type, exports, types, engines } });
}
assert.deepEqual(compare(...snapshots), compare(...originals));
await writeFile(new URL('../examples/chalk.json', import.meta.url), JSON.stringify(snapshots, null, 2) + '\n');
