import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { MAX_COMPRESSED_BYTES, readArchive } from '../src/archive.js';

// Small tar fixtures allow testing malformed headers without an external tar binary.
function entry(name, data = '', { type = '0', prefix = '', size } = {}) {
  const content = Buffer.from(data);
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write((size ?? content.length).toString(8).padStart(11, '0'), 124);
  header.fill(32, 148, 156);
  header.write(type, 156);
  header.write('ustar\0' + '00', 257);
  header.write(prefix, 345, 155);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([header, content, Buffer.alloc((512 - content.length % 512) % 512)]);
}

const manifest = { name: '@example/fixture', version: '1.0.0', scripts: { install: 'exit 1' } };
const json = JSON.stringify(manifest);
const pkg = entry('package/package.json', json);
const end = Buffer.alloc(1024);
const pack = (...members) => gzipSync(Buffer.concat([...members, end]));
const digest = data => createHash('sha256').update(data).digest('hex');

function pax(key, value) {
  const body = ' ' + key + '=' + value + '\n';
  const bytes = Buffer.byteLength(body);
  let length = bytes + 1;
  while (length !== bytes + String(length).length) length++;
  return length + body;
}

test('reports unpacked bytes and sorted, root-relative files with SHA-256 of content only', async () => {
  const binary = randomBytes(100_000);
  const bytes = pack(
    entry('package/', '', { type: '5' }),
    pkg,
    entry('out.bin', binary, { prefix: 'package/lib' }),
    entry('./package/empty', '', { type: '\0' }),
  );
  assert.deepEqual(await readArchive(new Uint8Array(bytes)), {
    manifest,
    compressedSize: bytes.length,
    unpackedSize: binary.length + Buffer.byteLength(json),
    files: [
      { path: 'empty', size: 0, sha256: digest('') },
      { path: 'lib/out.bin', size: binary.length, sha256: digest(binary) },
      { path: 'package.json', size: Buffer.byteLength(json), sha256: digest(json) },
    ],
  });
});

test('reads a UTF-8 BOM in the manifest under a nonstandard common folder', async () => {
  const bytes = pack(entry('dist/package.json', '\ufeff' + json), Buffer.alloc(1024));
  const result = await readArchive(bytes);
  assert.deepEqual(result.manifest, manifest);
  assert.equal(result.files[0].size, Buffer.byteLength(json) + 3);
});

test('PAX lengths use bytes and local fields apply to just one member', async () => {
  const path = 'lib/' + '界'.repeat(50) + '.js';
  const attrs = pax('path', 'package/' + path) + pax('mtime', '1') + pax('size', '4');
  const bytes = pack(
    entry('GlobalHead', pax('comment', 'example'), { type: 'g' }),
    entry('PaxHeader/foo', attrs, { type: 'x' }),
    entry('package/short', 'test', { size: 0 }),
    pkg,
  );
  const result = await readArchive(bytes);
  assert.deepEqual(result.files[0], { path, size: 4, sha256: digest('test') });
  assert.equal(result.files[1].path, 'package.json');
});

test('honors GNU long names', async () => {
  const path = 'a'.repeat(150);
  const name = entry('././@LongLink', 'package/' + path + '\0', { type: 'L' });
  const result = await readArchive(pack(name, entry('package/short'), pkg));
  assert.equal(result.files[0].path, path);
});

test('rejects unsafe names, including extended names', async () => {
  for (const path of ['/package/a', 'package/../x', 'package//a', 'package/a\\b',
    'C:/a', 'package/C:/a', 'package/./a', 'package/a\nb', 'package/a\u202eb']) {
    await assert.rejects(readArchive(pack(pkg, entry(path))), /Unsafe/);
  }
  for (const path of ['package/../x', 'package/' + 'a'.repeat(4097), 'package/a\0b']) {
    const meta = entry('pax', pax('path', path), { type: 'x' });
    await assert.rejects(readArchive(pack(pkg, meta, entry('package/ok'))), /Unsafe/);
  }
});

test('rejects duplicate paths and files from multiple folders', async () => {
  await assert.rejects(readArchive(pack(pkg, entry('./package/package.json'))), /Duplicate/);
  await assert.rejects(readArchive(pack(pkg, entry('other/a'))), /common package folder/);
  await assert.rejects(readArchive(pack(entry('package.json', json))), /common package folder/);
});

test('rejects file and folder conflicts independent of member order', async () => {
  const file = entry('package/lib');
  const child = entry('package/lib/index.js');
  const sibling = entry('package/lib.js');
  const dir = entry('package/lib/', '', { type: '5' });
  await assert.rejects(readArchive(pack(pkg, file, dir)), /both a file/);
  await assert.rejects(readArchive(pack(pkg, child, sibling, file)), /both a file/);
  assert.equal((await readArchive(pack(pkg, dir, sibling, child))).files.length, 3);
});

test('rejects links, devices, sparse entries, and nonempty directories', async () => {
  for (const type of ['1', '2', '3', '4', '6', 'S']) {
    await assert.rejects(readArchive(pack(pkg, entry('package/a', '', { type }))), /Unsupported/);
  }
  const sparse = entry('pax', pax('GNU.sparse.size', '5'), { type: 'x' });
  await assert.rejects(readArchive(pack(pkg, sparse)), /sparse/);
  await assert.rejects(readArchive(pack(pkg, entry('package/a', 'x', { type: '5' }))), /directory/);
});

test('requires a valid package manifest and meaningful identifiers', async () => {
  await assert.rejects(readArchive(pack(entry('package/sub/package.json', json))), /No package.json/);
  for (const data of ['{', Buffer.from([255]), 'null', '{}', '{"name":42,"version":"1"}',
    '{"name":"a","version":" "}', '{"name":"a\\nb","version":"1"}']) {
    await assert.rejects(readArchive(pack(entry('package/package.json', data))), /package.json/);
  }
});

test('rejects invalid, damaged and incomplete gzip streams', async () => {
  await assert.rejects(readArchive(null), /Uint8Array/);
  await assert.rejects(readArchive(pkg), /gzip/);
  const bytes = pack(pkg);
  await assert.rejects(readArchive(bytes.subarray(0, -4)), /gzip/);
  bytes[bytes.length - 8] ^= 1;
  await assert.rejects(readArchive(bytes), /gzip/);
});

test('checks tar header checksums, payload lengths, end blocks and trailing data', async () => {
  const damaged = Buffer.from(pkg);
  damaged[90] ^= 1;
  await assert.rejects(readArchive(pack(damaged)), /checksum/);
  await assert.rejects(readArchive(gzipSync(pkg.subarray(0, 515))), /Truncated/);
  await assert.rejects(readArchive(gzipSync(Buffer.concat([pkg, Buffer.alloc(512)]))), /Truncated/);
  await assert.rejects(readArchive(pack(pkg, Buffer.alloc(512), pkg)), /end marker/);
  await assert.rejects(readArchive(pack(pkg, end, pkg)), /after tar end/);
  await assert.rejects(readArchive(pack(pkg, end, Buffer.alloc(7))), /padding/);
});

test('rejects malformed and orphaned PAX metadata', async () => {
  for (const bad of ['x path=abc\n', '0 x=y\n', '100 x=y\n', '6 foo\n', pax('size', '-1')]) {
    await assert.rejects(readArchive(pack(entry('pax', bad, { type: 'x' }), pkg)), /PAX/);
  }
  const metadata = pax('path', 'package/data.txt');
  await assert.rejects(readArchive(pack(pkg, entry('pax', metadata, { type: 'x' }))), /Missing member/);
  await assert.rejects(readArchive(pack(entry('pax', metadata, { type: 'g' }), pkg)), /global PAX/);
});

test('applies byte limits before allocating oversized member bodies', async () => {
  await assert.rejects(readArchive(new Uint8Array(MAX_COMPRESSED_BYTES + 1)), /32 MiB/);
  const size = 1024 * 1024 + 1;
  await assert.rejects(readArchive(pack(entry('package/package.json', '', { size }))), /1 MiB/);
  await assert.rejects(readArchive(pack(entry('pax', '', { size, type: 'x' }))), /1 MiB/);
  await assert.rejects(readArchive(pack(entry('package/a', '', { size: 2 ** 27 }))), /128 MiB/);
});

test('caps file counts even for empty files', async () => {
  const files = Array.from({ length: 10_000 }, (_, i) => entry('package/' + i));
  await assert.rejects(readArchive(pack(pkg, ...files)), /10,000 files/);
});
