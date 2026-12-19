// Inline the three dependency-free ES modules and both example archives.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';

const read = (name, encoding = 'utf8') => readFileSync(new URL('../' + name, import.meta.url), encoding);
const source = ['archive', 'compare', 'format'].map(name => {
  const code = read('src/' + name + '.js');
  const names = Array.from(code.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm), m => m[1]);
  const keys = names.join(', ');
  return 'const { ' + keys + ' } = (() => {\n' + code.replace(/^export /gm, '') +
    '\nreturn { ' + keys + ' };\n})();';
});
const demo = ['before', 'after'].map(name => read('examples/' + name + '.tgz', 'base64'));
const chalk = JSON.parse(read('examples/chalk.json'));
const code = ['"use strict";', ...source, 'const samples = ' + JSON.stringify(demo) + ';',
  'const chalkSnapshots = ' + JSON.stringify(chalk) + ';',
  read('web/app.js')].join('\n').replaceAll('\r\n', '\n');
new Script(code); // Fail the build on unsupported module syntax or duplicate names.
if (/<\/script/i.test(code)) throw Error('Inline script would end early');
const hash = createHash('sha256').update(code).digest('base64');
const html = read('web/index.html')
  .replace('<!-- styles -->', () => '<style>' + read('web/style.css') + '</style>')
  .replace('<!-- app -->', () => '<script>' + code + '</script>')
  .replace('SCRIPT_HASH', hash)
  .replaceAll('APP_VERSION', JSON.parse(read('package.json')).version);
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/index.html', import.meta.url), html);
console.log('Built dist/index.html (' + Buffer.byteLength(html) + ' bytes)');
