// scripts/build.js provides the comparison modules, samples and chalkSnapshots.
const el = id => document.getElementById(id);
const node = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content != null) element.textContent = content;
  if (className) element.className = className;
  return element;
};
const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
function size(n) {
  if (n == null) return '—';
  const unit = n >= 1048576 ? 2 : n >= 1024 ? 1 : 0;
  return numbers.format(n / 1024 ** unit) + ' ' + ['B', 'KiB', 'MiB'][unit];
}
const signed = n => (n < 0 ? '−' : n > 0 ? '+' : '') + size(Math.abs(n));
const clean = value => escapeControls(value).slice(0, 4096);
const diff = f => (f.after ?? 0) - (f.before ?? 0);
const slots = [el('base'), el('candidate')];
const labels = ['baseline', 'candidate'];
const sortButtons = [...document.querySelectorAll('th button')];
const pageSize = 50;
let pair = [null, null];
let isDemo = false;
let report;
let activeSlot, generation = 0, start = 0, sortKey = 'delta', direction = -1, visibleCount;
let toastTimer;
function toast(message) {
  clearTimeout(toastTimer);
  el('toast').textContent = message;
  el('toast').hidden = false;
  toastTimer = setTimeout(() => el('toast').hidden = true, 3000);
}
function status(message = '', bad = false) {
  el('message').hidden = !message;
  el('message').textContent = message;
  el('message').classList.toggle('bad', bad);
}
function renderSlots() {
  const chalk = isDemo && pair[0]?.manifest?.name === 'chalk';
  el('switch-example').hidden = !isDemo;
  el('switch-example').textContent = chalk ? 'Try the missing file example' : 'Try Chalk 4 → 5';
  el('chalk-context').hidden = !chalk;
  if (chalk) el('chalk-context').querySelector('strong').textContent =
    'Chalk ' + pair[0].manifest.version + ' → ' + pair[1].manifest.version;
  slots.forEach((button, i) => {
    const pkg = pair[i];
    const title = pkg ? pkg.filename : 'Choose ' + labels[i] + ' .tgz';
    button.querySelector('strong').textContent = title;
    button.title = pkg ? title + ' · Click to replace' : title;
    button.setAttribute('aria-label', pkg ? 'Replace ' + labels[i] + ' ' + title : title);
  });
  el('switch').disabled = !pair.every(Boolean);
  el('reset').querySelector('span').textContent = isDemo ? 'Clear example' : 'Clear files';
  el('reset').hidden = !pair.some(Boolean) && !isDemo;
  el('hint').textContent = !pair.some(Boolean) ? 'Choose two archives to compare' :
    pair.every(Boolean) ? 'Check the selected archives' : 'Choose the ' + labels[pair[0] ? 1 : 0] + ' archive';
}
function renderFindings() {
  const findings = report.findings;
  const counts = ['error', 'warning', 'info'].map(key => {
    const n = findings.filter(f => f.severity === key).length;
    return n ? n + ' ' + (key === 'info' ? 'note' : key) + (n === 1 ? '' : 's') : '';
  });
  el('counts').textContent = counts.filter(Boolean).join(' · ');
  const list = el('findings');
  list.replaceChildren();
  if (!findings.length) {
    const ok = node('div', null, 'finding');
    ok.append(node('span', '✓', 'severity ok'), node('strong', 'No issues found in the checked fields.'));
    list.append(ok, node('p', 'Check the file changes and run consumer tests before publishing.'));
  }
  for (const f of findings.slice(0, visibleCount)) {
    const row = node('div', null, 'finding');
    const badge = node('span', {error:'×', warning:'!', info:'i'}[f.severity], 'severity ' + f.severity);
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', f.severity);
    badge.title = f.severity + ' · ' + f.code;
    const body = node('div');
    body.append(node('strong', clean(f.title)), node('p', clean(f.detail)));
    row.append(badge, body);
    list.append(row);
  }
  el('more').hidden = findings.length <= visibleCount;
}
function renderSize() {
  const {before, after} = report;
  const max = Math.max(before.unpackedSize, after.unpackedSize, 1);
  el('growth').textContent = signed(after.unpackedSize - before.unpackedSize);
  el('chart').replaceChildren();
  for (const pkg of [before, after]) {
    const bar = node('div');
    const caption = node('div', null, 'bar-caption');
    const amount = node('b', size(pkg.unpackedSize));
    amount.title = numbers.format(pkg.unpackedSize) + ' bytes';
    caption.append(node('span', pkg === before ? 'Baseline' : 'Candidate'), amount);
    const track = node('div', null, 'track');
    const fill = node('div');
    fill.style.width = (100 * pkg.unpackedSize / max) + '%';
    track.append(fill);
    bar.append(caption, track);
    el('chart').append(bar);
  }
  el('gzip').textContent = size(before.compressedSize) + ' → ' + size(after.compressedSize);
  el('count').textContent = before.fileCount + ' → ' + after.fileCount;
}
function table() {
  if (!report) return;
  const query = el('query').value.toLowerCase().trim();
  const filter = el('filter').value;
  const value = f => sortKey === 'delta' ? Math.abs(diff(f)) : f[sortKey] ?? -1;
  const rows = report.files.filter(f =>
    (filter === 'all' || (filter === 'diff' ? f.status !== 'unchanged' : filter === f.status)) &&
    f.path.toLowerCase().includes(query)
  ).sort((a, b) => direction * (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0));
  for (const button of sortButtons) {
    const key = button.dataset.sort;
    button.parentNode.removeAttribute('aria-sort');
    if (key === sortKey) button.parentNode.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
    if (key === 'delta') button.title = 'Sort by absolute size change';
  }
  const files = el('files');
  files.replaceChildren();
  for (const file of rows.slice(start, start + pageSize)) {
    const item = node('tr');
    const flag = node('td');
    flag.append(node('span', file.status, 'pill ' + file.status));
    const path = node('td', clean(file.path));
    path.title = size(file.before) + ' → ' + size(file.after);
    item.append(path, flag, node('td', size(file.before)), node('td', size(file.after)), node('td', signed(diff(file))));
    files.append(item);
  }
  const end = Math.min(start + pageSize, rows.length);
  el('shown').textContent = rows.length ? (start + 1) + '–' + end + ' of ' + rows.length : 'No matching files';
  el('back').disabled = start === 0;
  el('next').disabled = end >= rows.length;
  el('back').parentNode.hidden = rows.length <= pageSize;
}
function refresh() {
  renderSlots();
  report = null;
  el('report').hidden = true;
  el('empty').hidden = false;
  status();
  if (!pair.every(Boolean)) return;
  try {
    report = compare(pair[0], pair[1]);
  } catch (error) {
    status(clean(error.message), true);
    return;
  }
  el('empty').hidden = true;
  el('report').hidden = false;
  el('package').textContent = clean(report.before.name);
  el('versions').textContent = clean(report.before.version) + ' → ' + clean(report.after.version);
  el('example').hidden = !isDemo;
  visibleCount = 25;
  el('findings').scrollTop = 0;
  renderFindings();
  renderSize();
  el('query').value = '';
  el('filter').value = 'all';
  start = 0;
  sortKey = 'delta';
  direction = -1;
  el('total').textContent = report.files.length;
  table();
}
async function loadExample() {
  const current = ++generation;
  status('Reading example…');
  try {
    const list = [];
    for (const sample of samples) {
      const pkg = await readArchive(Uint8Array.from(atob(sample), c => c.charCodeAt(0)));
      list.push({ ...pkg, filename: 'palette-kit-' + pkg.manifest.version + '.tgz' });
    }
    if (current !== generation) return;
    pair = list;
    isDemo = true;
    refresh();
  } catch (error) {
    if (current === generation) status(clean(error.message), true);
  }
}
async function loadFile(file, i) {
  if (!file) return;
  if (isDemo) pair = [null, null];
  isDemo = false;
  const pending = { filename: 'Reading ' + labels[i] + '…' };
  ++generation;
  pair[i] = pending;
  renderSlots();
  el('switch').disabled = true;
  el('report').hidden = true;
  el('empty').hidden = true;
  status('Reading package…');
  try {
    if (file.size > MAX_COMPRESSED_BYTES) throw Error('Compressed archive exceeds 32 MiB.');
    const pkg = await readArchive(new Uint8Array(await file.arrayBuffer()));
    if (pair[i] !== pending) return;
    pair[i] = { ...pkg, filename: clean(file.name) };
    if (!pair.some(p => p && !p.manifest)) refresh();
  } catch (error) {
    if (pair[i] !== pending) return;
    pair[i] = null;
    if (!pair.some(p => p && !p.manifest)) refresh();
    status('Could not read ' + labels[i] + '. ' + clean(error.message), true);
  }
}
slots.forEach((button, i) => {
  button.onclick = () => {
    activeSlot = i;
    el('picker').value = '';
    el('picker').click();
  };
  button.ondragover = event => {
    event.preventDefault();
    button.classList.add('over');
  };
  button.ondragleave = event => {
    if (!button.contains(event.relatedTarget)) button.classList.remove('over');
  };
  button.ondrop = event => {
    event.preventDefault();
    button.classList.remove('over');
    const files = event.dataTransfer.files;
    if (files.length !== 1) return status('Drop one .tgz file in each slot.', true);
    loadFile(files[0], i);
  };
});
for (const type of ['drop', 'dragover']) document.addEventListener(type, event => event.preventDefault());
el('picker').onchange = e => loadFile(e.target.files[0], activeSlot);
el('switch').onclick = () => { pair.reverse(); refresh(); };
el('reset').onclick = () => {
  ++generation;
  pair = [null, null];
  isDemo = false;
  el('picker').value = '';
  refresh();
};
el('demo').onclick = loadExample;
function loadChalk() {
  ++generation;
  pair = [...chalkSnapshots];
  isDemo = true;
  refresh();
}
el('switch-example').onclick = () => {
  if (pair[0].manifest.name === 'chalk') loadExample();
  else loadChalk();
};
el('more').onclick = () => { visibleCount += 50; renderFindings(); };
el('query').oninput = el('filter').onchange = () => { start = 0; table(); };
el('back').onclick = () => { start -= pageSize; table(); };
el('next').onclick = () => { start += pageSize; table(); };
for (const button of sortButtons) button.onclick = () => {
  direction = sortKey === button.dataset.sort ? -direction : 1;
  sortKey = button.dataset.sort;
  start = 0;
  table();
};
function download(body, type, name) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = node('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
el('save').onclick = () => download(JSON.stringify(report, null, 2) + '\n', 'application/json', 'tarbloom.json');
el('copy-md').onclick = async () => {
  const body = markdown(report);
  try {
    await navigator.clipboard.writeText(body);
    toast('Markdown copied');
  } catch {
    download(body, 'text/markdown', 'tarbloom.md');
    toast('Clipboard unavailable. Downloading Markdown instead.');
  }
};
el('help').onclick = () => el('guide').showModal();
el('close-guide').onclick = () => el('guide').close();
if (location.hash === '#chalk') loadChalk();
else loadExample();
