import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildAssets} from '../tools/build.mjs';

// Parse only the attached baseline's static data literal. Never run an arbitrary Worker.
export async function baselineAssets(path) {
  const source = await readFile(path,'utf8');
  const match = /^const STATIC = (\{[\s\S]*?\n\});$/m.exec(source);
  if (!match) throw Error('Expected the 10.6 Dashboard bundle');
  return JSON.parse(match[1]);
}
export async function runtime(assets = awaitAssets, all = true) {
  assets = await assets;
  const context = vm.createContext({crypto,Blob,setTimeout,clearTimeout,structuredClone,AbortController,URL,TextEncoder,TextDecoder});
  for (const [,route] of assets['/'].matchAll(/<script defer src="([^"]+)"/g)) {
    if (route === '/app.js' || (!all && route !== '/engine.js')) continue;
    vm.runInContext(assets[route], context, {filename:route});
  }
  return context;
}
const awaitAssets = buildAssets();
export const plain = value => JSON.parse(JSON.stringify(value));
export const sha = text => createHash('sha256').update(text).digest('hex');
export function rng(seed) {
  return () => {seed = (Math.imul(seed,1664525) + 1013904223) >>> 0; return seed / 2 ** 32;};
}
