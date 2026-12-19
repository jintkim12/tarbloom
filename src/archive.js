const MIB = 1024 * 1024;
export const MAX_COMPRESSED_BYTES = 32 * MIB;
const MAX_INFLATED_BYTES = 128 * MIB;
const MAX_FILES = 10_000;
const BLOCK = 512;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const controls = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

// Small compressed chunks let the inflater apply backpressure even on highly
// compressible inputs. Keep just the current member and a leftover chunk.
function inflate(bytes) {
  let offset = 0;
  const input = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + 8192));
      offset += 8192;
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader();
  let rest = new Uint8Array();
  let remaining = MAX_INFLATED_BYTES;

  async function nextChunk() {
    try {
      return (await reader.read()).value;
    } catch {
      throw new Error('Invalid or incomplete gzip stream.');
    }
  }

  function consume(length) {
    if (length > remaining) throw new Error('Inflated tar exceeds 128 MiB.');
    remaining -= length;
  }

  async function read(length) {
    consume(length);
    const result = new Uint8Array(length);
    let written = 0;
    while (written < length) {
      if (!rest.length) {
        rest = await nextChunk();
        if (!rest) throw new Error('Truncated tar archive.');
      }
      const count = Math.min(length - written, rest.length);
      result.set(rest.subarray(0, count), written);
      written += count;
      rest = rest.subarray(count);
    }
    return result;
  }

  async function finish() {
    while (rest) {
      consume(rest.length);
      for (let i = 0; i < rest.length; i++) {
        if (rest[i]) throw new Error('Unexpected data after tar end marker.');
      }
      rest = await nextChunk();
    }
    if (remaining % BLOCK) throw new Error('Truncated tar padding.');
  }

  return { read, finish, close: () => reader.cancel().catch(() => {}) };
}

function field(bytes) {
  const end = bytes.indexOf(0);
  return utf8.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

function octal(bytes) {
  const value = utf8.decode(bytes).replace(/[\0 ]+$/, '').trimStart();
  if (!/^[0-7]+$/.test(value)) throw new Error('Invalid octal tar header field.');
  return Number.parseInt(value, 8);
}

function verifyHeader(header) {
  // Tar checksums count the checksum field itself as eight ASCII spaces.
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
  if (sum !== octal(header.subarray(148, 156))) throw new Error('Invalid tar header checksum.');
}

function headerPath(header) {
  const name = field(header.subarray(0, 100));
  if (field(header.subarray(257, 263)) !== 'ustar') return name;
  const prefix = field(header.subarray(345, 500));
  return prefix ? prefix + '/' + name : name;
}

// PAX lengths count bytes, including the decimal length and trailing newline.
function paxFields(bytes) {
  const fields = {};
  for (let start = 0; start < bytes.length;) {
    const space = bytes.indexOf(32, start);
    if (space <= start || space - start > 7) throw new Error('Invalid PAX record length.');
    const length = utf8.decode(bytes.subarray(start, space));
    const end = start + Number(length);
    if (!/^\d+$/.test(length) || end <= space + 2 || end > bytes.length || bytes[end - 1] !== 10) {
      throw new Error('Invalid PAX record.');
    }
    const record = utf8.decode(bytes.subarray(space + 1, end - 1));
    const separator = record.indexOf('=');
    if (separator <= 0) throw new Error('Invalid PAX field.');
    const key = record.slice(0, separator);
    const value = record.slice(separator + 1);
    if (key === 'path') fields.path = value;
    if (key === 'size') {
      if (!/^\d+$/.test(value)) throw new Error('Invalid PAX member size.');
      fields.size = Number(value);
    }
    if ((key === 'linkpath' && value) || key.startsWith('GNU.sparse.') || key === 'SCHILY.realsize') {
      throw new Error('Links and sparse files are unsupported.');
    }
    start = end;
  }
  return fields;
}

function splitPath(raw, directory) {
  if (raw.length > 4096 || raw.includes('\\') || controls.test(raw)) {
    throw new Error('Unsafe or excessively long tar path.');
  }
  const segments = raw.replace(/^\.\//, '').split('/');
  if (directory && segments.at(-1) === '') segments.pop();
  if (segments.some(s => !s || s === '.' || s === '..' || /^[a-z]:/i.test(s))) {
    throw new Error('Unsafe tar path.');
  }
  if (!directory && segments.length < 2) throw new Error('Files need a common package folder.');
  return { root: segments[0], path: segments.slice(1).join('/') };
}

function checkConflicts(files, directories) {
  // Sorting with trailing slashes puts a file next to its first descendant,
  // even when unrelated siblings (such as "lib.js") share the same prefix.
  const paths = [...files, ...directories].map(path => path + '/').sort();
  for (let i = 1; i < paths.length; i++) {
    const previous = paths[i - 1];
    if (paths[i].startsWith(previous) && files.has(previous.slice(0, -1))) {
      throw new Error('Path used as both a file and a directory.');
    }
  }
}

function parseManifest(bytes) {
  let manifest;
  try {
    manifest = JSON.parse(utf8.decode(bytes).replace(/^\ufeff/, ''));
  } catch {
    throw new Error('Invalid UTF-8 or JSON in package.json.');
  }
  for (const field of ['name', 'version']) {
    const value = manifest?.[field];
    if (typeof value !== 'string' || !value.trim() || controls.test(value)) {
      throw new Error('Missing or invalid ' + field + ' in package.json.');
    }
  }
  return manifest;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** Read a gzip-compressed npm tarball without extracting or running its contents. */
export async function readArchive(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected a Uint8Array of .tgz data.');
  if (bytes.length > MAX_COMPRESSED_BYTES) throw new Error('Compressed archive exceeds 32 MiB.');
  if (bytes[0] !== 31 || bytes[1] !== 139) throw new Error('Expected a gzip-compressed .tgz file.');
  if (!globalThis.crypto?.subtle || !globalThis.DecompressionStream) {
    throw new Error('Use a modern browser over HTTPS or localhost, or Node.js 22 or newer.');
  }
  const { read, finish, close } = inflate(bytes);
  const files = [];
  const seen = new Set();
  const directories = new Set();
  let root, manifest, pending, emptyDigest;
  let unpackedSize = 0;
  try {
    for (let records = 0; ; records++) {
      const header = await read(BLOCK);
      if (!header.some(Boolean)) {
        if (pending) throw new Error('Missing member after tar metadata.');
        // Require both end blocks, then drain padding to validate the gzip trailer.
        if ((await read(BLOCK)).some(Boolean)) throw new Error('Invalid tar end marker.');
        await finish();
        break;
      }
      if (records >= 25_000) throw new Error('Archive exceeds 25,000 tar records.');
      verifyHeader(header);
      const type = String.fromCharCode(header[156] || 48);
      const headerSize = octal(header.subarray(124, 136));
      if (type === 'x' || type === 'g' || type === 'L') {
        if (headerSize > MIB) throw new Error('Tar metadata exceeds 1 MiB.');
        const data = await read(headerSize);
        await read((BLOCK - headerSize % BLOCK) % BLOCK);
        const fields = type === 'L' ? { path: field(data) } : paxFields(data);
        if (type === 'g') {
          if (Object.keys(fields).length) throw new Error('Unsupported global PAX path or size.');
        } else {
          pending = { ...pending, ...fields };
        }
        continue;
      }
      if (type !== '0' && type !== '5') throw new Error('Unsupported tar member. Links are not allowed.');
      const size = pending?.size ?? headerSize;
      const entry = splitPath(pending?.path ?? headerPath(header), type === '5');
      pending = undefined;
      root ??= entry.root;
      if (entry.root !== root) throw new Error('Files need a common package folder.');
      if (type === '5') {
        if (size) throw new Error('Invalid tar directory size.');
        if (entry.path) directories.add(entry.path);
        continue;
      }
      const { path } = entry;
      if (seen.has(path)) throw new Error('Duplicate file path in tar archive.');
      if (files.length >= MAX_FILES) throw new Error('Archive exceeds 10,000 files.');
      if (path === 'package.json' && size > MIB) throw new Error('package.json exceeds 1 MiB.');
      seen.add(path);
      const content = await read(size);
      await read((BLOCK - size % BLOCK) % BLOCK);
      if (path === 'package.json') manifest = parseManifest(content);
      const hash = size ? await sha256(content) : (emptyDigest ??= await sha256(content));
      files.push({ path, size, sha256: hash });
      unpackedSize += size;
    }
  } finally {
    await close();
  }
  if (!manifest) throw new Error('No package.json found at the package root.');
  checkConflicts(seen, directories);
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { manifest, files, compressedSize: bytes.length, unpackedSize };
}
