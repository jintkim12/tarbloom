// Build two synthetic npm packages with actual npm pack, outside the working tree.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env.npm_execpath) throw Error('Use npm run examples');
const sandbox = mkdtempSync(join(tmpdir(), 'tarbloom-example-'));
try {
  for (const next of [false, true]) {
    const side = next ? 'after' : 'before';
    const root = join(sandbox, side);
    const put = (name, value) => writeFileSync(join(root, name), value + '\n');
    mkdirSync(join(root, 'dist'), { recursive: true });
    const manifest = {
      name: '@demo/palette-kit',
      version: next ? '2.4.0' : '2.3.1',
      type: 'module',
      types: './dist/index.d.ts',
      exports: { '.': './dist/index.js', './mix': './dist/mix.js',
        ...next ? { './swatches': './dist/swatches.js' } : { './legacy': './dist/legacy.js' } },
      engines: { node: next ? '>=20' : '>=18' },
      license: 'MIT'
    };
    put('package.json', JSON.stringify(manifest, null, 2));
    put('README.md', '# Palette Kit\n\nExample package for Tarbloom. The colors are generated in HSL.');
    put('dist/mix.js', 'export const mix = (a, b) => Math.round((a + b) / 2)');
    const shades = Array.from({ length: 256 }, (_, n) => '#' + n.toString(16).padStart(2, '0').repeat(3));
    put('dist/grays.json', JSON.stringify(shades, null, 2));
    put('dist/index.js', 'export { mix } from "./mix.js"' + (next ? '\nexport { swatches } from "./swatches.js"' : ''));
    if (next) {
      const colors = Array.from({ length: 120 }, (_, h) => 'hsl(' + (h * 3) + ' 72% 48%)');
      put('dist/swatches.js', 'export const swatches = ' + JSON.stringify(colors, null, 2));
    } else {
      put('dist/index.d.ts', 'export declare function mix(a: number, b: number): number');
      put('dist/legacy.js', 'export { mix as blend } from "./mix.js"');
    }
    const name = execFileSync(process.execPath, [process.env.npm_execpath,
      'pack', '--ignore-scripts', '--offline', '--silent'], { cwd: root, encoding: 'utf8' }).trim();
    copyFileSync(join(root, name), new URL('../examples/' + side + '.tgz', import.meta.url));
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
