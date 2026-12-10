import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFile(resolve(root, name), 'utf8');
export const manifest = JSON.parse(await read('build-manifest.json'));
async function source(part) {
  if (typeof part === 'string') return (await read(part)).replaceAll('{{VERSION}}', manifest.version);
  const pins = JSON.parse(await read(part.constants));
  return "'use strict';\n" + Object.entries(pins).map(([name, value]) => 'const ' + name + ' = ' + JSON.stringify(value) + ';').join('\n');
}
export async function buildAssets() {
  const assets = {};
  for (const [route, recipe] of Object.entries(manifest.assets)) {
    if (Array.isArray(recipe)) {
      assets[route] = (await Promise.all(recipe.map(source))).join('\n');
    } else {
      const json = (await read(recipe.model)).trim();
      JSON.parse(json);
      const notice = recipe.notice ? await read(recipe.notice) : "'use strict';\n";
      assets[route] = notice + 'globalThis.' + recipe.global + '=' + json + ';\n';
    }
  }
  return assets;
}
export async function bundle() {
  const worker = (await Promise.all(manifest.worker.map(read))).join('\n');
  return '// Reality Debugger ' + manifest.version + ' — generated from modular source.\n' +
    'const RELEASE_VERSION = ' + JSON.stringify(manifest.version) + ';\n' +
    'const STATIC = ' + JSON.stringify(await buildAssets()) + ';\n' + worker;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const directory = resolve(root,'dist');
  await mkdir(directory, {recursive:true});
  const path = resolve(directory,'reality-debugger-review.mjs');
  const temporary = path + '.' + process.pid + '.tmp';
  await writeFile(temporary, await bundle());
  await rename(temporary, path);
  console.log(path);
}
