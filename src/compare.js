// Compare the files actually in two archives, without importing either package.
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length ? value : undefined;
const rank = { error: 0, warning: 1, info: 2 };

function summary({ manifest: { name, version }, files, compressedSize, unpackedSize }) {
  return { name, version, compressedSize, unpackedSize, fileCount: files.length };
}

function diffFiles(before, after) {
  const index = files => new Map(files.map(file => [file.path, file]));
  const a = index(before);
  const b = index(after);
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(path => {
    const left = a.get(path);
    const right = b.get(path);
    let status = 'unchanged';
    if (!left) status = 'added';
    else if (!right) status = 'removed';
    else if (left.sha256 !== right.sha256 || left.size !== right.size) status = 'changed';
    return { path, status, before: left?.size ?? null, after: right?.size ?? null };
  });
}

function commands({ name, bin }) {
  if (text(bin)) return new Map([[name.split('/').at(-1), bin]]);
  return new Map(isRecord(bin) ? Object.entries(bin).filter(([, file]) => text(file)) : []);
}

function legacyTarget(files, field, target) {
  const path = target.replace(/\\/g, '/').split('/').filter(part => part && part !== '.').join('/');
  if (files.has(path)) return;
  if (field === 'main' || field === 'module') {
    const extensions = ['.js', '.json', '.node'];
    if (field === 'module') extensions.push('.mjs', '.cjs', '.ts');
    const index = path ? path + '/index' : 'index';
    if (extensions.some(ext => files.has(path + ext) || files.has(index + ext))) return;
  }
  if (field === 'types' || field === 'typings') {
    const stem = path.replace(/\.[cm]?js$/, '');
    const suffixes = ['.d.ts', '.d.mts', '.d.cts', '.ts', '.mts', '.cts', '/index.d.ts'];
    if (suffixes.some(ext => files.has(stem + ext))) return;
  }
  return path || target;
}

// Match one nonempty capture. All '*' occurrences in a target must refer to
// that same capture. Avoid building a regular expression from package input.
function matcher(pattern) {
  const start = pattern.indexOf('*');
  const prefix = pattern.slice(0, start);
  const suffix = pattern.slice(start + 1);
  const count = pattern.split('*').length - 1;
  return value => {
    const width = (value.length - pattern.length + count) / count;
    if (width < 1 || !Number.isInteger(width) || !value.startsWith(prefix)) return;
    const part = value.slice(start, start + width);
    if (count === 1) return value.endsWith(suffix) ? part : undefined;
    if (pattern.replaceAll('*', () => part) === value) return part;
  };
}

function exportFile(target) {
  if (!text(target)?.startsWith('./')) return;
  const raw = target.slice(2).split(/[?#]/, 1)[0];
  if (/%2f|%5c|\\/i.test(raw)) return;
  try {
    const path = decodeURIComponent(raw);
    if (!path.split('/').some(part => !part || /^(?:\.{1,2}|node_modules)$/i.test(part))) return path;
  } catch {
    // Invalid URL escapes are handled like any other unsupported target.
  }
}

// Model the two Node entry modes for change detection. The file audit also
// visits custom conditions, even those that Node does not activate by default.
const modes = ['import', 'require'];

// A matching null stops a condition object, but an enclosing fallback array
// can continue. Flattening the branches loses that distinction.
function selectTarget(value, mode) {
  if (Array.isArray(value)) {
    let fallback = value.length ? undefined : null;
    for (const child of value) {
      const result = selectTarget(child, mode);
      if (result === null) fallback = null;
      else if (result !== undefined) return result;
    }
    return fallback;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (!['default', 'node', 'module-sync', 'node-addons', mode].includes(key)) continue;
      const result = selectTarget(child, mode);
      if (result !== undefined) return result;
    }
    return;
  }
  return value === null ? null : exportFile(value);
}

function inspect({ manifest, files }) {
  const paths = new Set(files.map(file => file.path));
  const issues = new Map();
  const bins = commands(manifest);
  const surface = new Map();
  const implicitIndex = !text(manifest.main) && manifest.exports == null
    && ['index.js', 'index.json', 'index.node'].find(path => paths.has(path));
  const issue = (severity, code, title, detail, path) => {
    const key = JSON.stringify([code, detail, path]);
    if (!issues.has(key)) issues.set(key, { severity, code, title, detail, ...(path && { path }) });
  };
  const missing = (source, path, uncertain = false) => {
    issue(uncertain ? 'warning' : 'error', 'missing-target', 'Entry file missing',
      source + ' points to ' + path + ', which is absent from the archive.', path);
  };
  for (const field of ['main', 'module', 'types', 'typings']) {
    const target = text(manifest[field]);
    if (!target) continue;
    const path = legacyTarget(paths, field, target);
    if (path) missing(field, path, paths.has(path + '/package.json'));
  }
  for (const [name, target] of bins) {
    const path = legacyTarget(paths, 'bin', target);
    if (path) missing('bin ' + name, path);
  }

  // Bound both the manifest tree and the product of pattern count and files.
  // Fail explicitly rather than silently returning an incomplete comparison.
  let work = 2_000_000;
  let characters = 8_000_000;
  let nodes = 50_000;
  function spend(length = 0) {
    if (--work < 0 || (characters -= length) < 0 || nodes < 0) {
      throw new Error('Package export expansion exceeds the comparison limit.');
    }
  }
  function* branches(value, conditions = [], depth = 0) {
    if (depth > 24) throw new Error('Package exports are nested too deeply.');
    nodes--;
    spend();
    if (Array.isArray(value)) {
      for (const child of value) {
        yield* branches(child, conditions, depth + 1);
        // A syntactically valid path wins even when its file is absent.
        if (exportFile(child)) break;
      }
    } else if (isRecord(value)) {
      for (const [condition, child] of Object.entries(value)) {
        yield* branches(child, [...conditions, condition], depth + 1);
        if (condition === 'default' && (child === null || exportFile(child))) break;
      }
    } else {
      spend(conditions.reduce((n, key) => n + key.length, 0));
      yield { conditions, target: value, path: exportFile(value) };
    }
  }
  const map = manifest.exports;
  const subpaths = isRecord(map) && Object.keys(map).some(key => key.startsWith('.'));
  const entries = subpaths ? Object.entries(map) : map == null ? [] : [['.', map]];
  const rules = new Map();
  const patterns = [];
  const routes = new Set();
  for (const [key, value] of entries) {
    if ((key !== '.' && !key.startsWith('./')) || key.indexOf('*') !== key.lastIndexOf('*')) {
      issue('warning', 'invalid-export', 'Check the export map', 'Unsupported export key ' + key + '.');
      continue;
    }
    const pattern = key.includes('*');
    const leaves = [...branches(value)];
    // Resolve once per rule, after branches has checked tree depth and size.
    const targets = modes.map(mode => selectTarget(value, mode));
    rules.set(key, { leaves, targets });
    if (pattern) patterns.push({ key, match: matcher(key) });
    else routes.add(key);
    for (const { target, path, conditions } of leaves) {
      if (target === null) continue;
      spend(key.length);
      const label = ['exports', key, ...conditions].join(' ');
      if (!path) {
        issue('warning', 'invalid-export', 'Check the export target',
          label + ' needs a valid package-relative file target starting with ./');
        continue;
      }
      if (!pattern || !path.includes('*')) {
        if (!paths.has(path)) missing(label, path);
        continue;
      }
      let matched = false;
      const capture = matcher(path);
      for (const file of paths) {
        spend();
        const part = capture(file);
        if (part === undefined || /(^|\/)node_modules(\/|$)/i.test(part)) continue;
        matched = true;
        spend(key.length + part.length);
        routes.add(key.replace('*', () => part));
        if (routes.size > 50_000) throw new Error('Package export expansion exceeds the comparison limit.');
      }
      if (!matched) issue('warning', 'empty-pattern', 'Export pattern matches no files',
        label + ' targets ' + path + ', but no packed file matches.', path);
    }
  }

  // Exact keys override patterns. More specific prefixes win, then longer
  // trailers. A winning null rule deliberately hides the matching subpath.
  patterns.sort(({ key: a }, { key: b }) => b.indexOf('*') - a.indexOf('*') || b.length - a.length);
  function resolve(route) {
    if (surface.has(route)) return surface.get(route);
    if (surface.size >= 50_000) throw new Error('Package export expansion exceeds the comparison limit.');
    let key = route;
    let part;
    if (!rules.has(route) || route.includes('*')) {
      key = patterns.find(({ match }) => {
        spend();
        part = match(route);
        return part !== undefined;
      })?.key;
    }
    if (!key) return;
    const { leaves, targets } = rules.get(key);
    const present = new Set();
    const selected = new Map();
    let example;
    let declared = false;
    for (const { path } of leaves) {
      spend();
      if (!path) continue;
      let file = path;
      if (path && part && path.includes('*')) {
        spend(path.length + part.length * (path.split('*').length - 1));
        file = path.replaceAll('*', () => part);
      }
      const packed = paths.has(file);
      declared = true;
      if (packed) example ??= file;
      for (const [index, mode] of modes.entries()) {
        if (targets[index] !== path) continue;
        selected.set(mode, file);
        if (packed) present.add(mode);
      }
    }
    const result = { example, present, selected, explicit: key === route && declared };
    surface.set(route, result);
    return result;
  }
  for (const route of routes) resolve(route);
  return { issues, bins, implicitIndex, surface, resolve };
}

function manifestChanges(a, b, old, next, warn) {
  for (const [name, target] of old.bins) {
    if (!next.bins.has(name)) warn('bin-removed', 'Command removed',
      'The ' + name + ' command previously pointed to ' + target + '.');
  }
  if ((text(a.types) || text(a.typings)) && !(text(b.types) || text(b.typings))) {
    warn('types-removed', 'Types field removed',
      'Check that TypeScript consumers can still find the declaration files.');
  }
  for (const field of ['main', 'module']) {
    if (text(a[field]) && !text(b[field])) warn(field + '-removed', field + ' field removed',
      'Check consumers that previously used ' + a[field] + '.');
  }
  if (old.implicitIndex && !next.implicitIndex && !text(b.main) && b.exports == null) {
    warn('index-removed', 'Default entry file removed',
      'The package previously used ' + old.implicitIndex + ' without declaring an entry point.', old.implicitIndex);
  }
  function change(code, title, from, to) {
    if (from !== to) warn(code, title, (from ?? 'Not declared') + ' → ' + (to ?? 'not declared'));
  }
  change('type-changed', 'Package type changed', text(a.type), text(b.type));
  change('node-changed', 'Node.js range changed', text(a.engines?.node), text(b.engines?.node));
  const peers = pkg => new Map(isRecord(pkg.peerDependencies) ? Object.entries(pkg.peerDependencies) : []);
  const left = peers(a);
  const right = peers(b);
  function peer(pkg, ranges, name) {
    const range = text(ranges.get(name));
    return range && pkg.peerDependenciesMeta?.[name]?.optional === true ? range + ' (optional)' : range;
  }
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    change('peer-changed', 'Peer dependency changed · ' + name, peer(a, left, name), peer(b, right, name));
  }
  if (a.exports == null && b.exports != null) {
    warn('exports-added', 'Export map introduced', 'Deep imports outside the new map may stop working.');
  } else if (a.exports != null && b.exports == null) {
    warn('exports-removed', 'Export map removed', 'Check existing imports against the new package layout.');
  } else {
    for (const [route, prior] of old.surface) {
      if (!prior.example) continue;
      const current = next.resolve(route);
      if (!current?.example) {
        // An explicit missing file was already reported by the target audit.
        if (!current?.explicit) warn('export-removed', 'Export removed · ' + route,
          'The previous package exposed ' + route + ' via ' + prior.example + '.', prior.example);
      } else {
        const lost = [...prior.present].filter(mode =>
          !current.present.has(mode) && !(current.explicit && current.selected.get(mode)));
        if (lost.length) warn('condition-removed', 'Export mode lost · ' + route,
          'No packed target was found for ' + lost.join(' or ') + ' under ' + route + '.', prior.example);
      }
    }
  }
}

/** Compare two readArchive results. No file contents are returned or run. */
export function compare(before, after) {
  if (before.manifest.name !== after.manifest.name) {
    throw new Error('Package names must match. Got ' + before.manifest.name + ' and ' + after.manifest.name + '.');
  }
  const old = inspect(before);
  const next = inspect(after);
  const findings = [];
  for (const [key, problem] of next.issues) {
    findings.push(old.issues.has(key)
      ? { ...problem, severity: 'info', detail: problem.detail + ' Also present in the baseline.' }
      : problem);
  }
  manifestChanges(before.manifest, after.manifest, old, next, (code, title, detail, path) => {
    findings.push({ severity: 'warning', code, title, detail, ...(path && { path }) });
  });
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return {
    before: summary(before),
    after: summary(after),
    findings,
    files: diffFiles(before.files, after.files),
  };
}
