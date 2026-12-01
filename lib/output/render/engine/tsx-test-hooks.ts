// Lets a node:test file, or a command or script reading a video in Node (`studio mix`'s sound check), load .tsx:
// import this first, then the module dynamically (a static import would load before this module runs). Node strips
// types from .ts but can't read JSX, so .tsx is transpiled with esbuild (a pinned dependency) as it loads. What only
// a bundler or a browser does at import stands in: an asset import (a face, a sound, a clip) is its file URL,
// @remotion/fonts' loadFont settles at once, @stamp-paint-styles is every workspace style, and a host's `@host/…`
// import is host-placeholder.ts's inert value.

import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const ASSET_FILE = /\.(ttf|otf|woff2?|wav|mp3|m4a|png|jpe?g|webp|mp4|mov|webm)$/;
const HOST_PLACEHOLDER = new URL('./host-placeholder.ts', import.meta.url).href;
// esbuild writes each import on a line of its own, in this form.
const HOST_IMPORT = /^import (.+?) from "(@host\/[^"]+)";$/gm;
const HOST_REEXPORT = /^export .+? from "@host\//m;
// A host's stylesheet or other import for its effect alone: nothing for Node to bind, so dropped.
const HOST_SIDE_EFFECT_IMPORT = /^import "@host\/[^"]+";$/gm;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@stamp-paint-styles') {
      return { url: new URL('../../../paint/style/engine/node-stamp-paint-styles.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === '@remotion/fonts') {
      return { url: 'data:text/javascript,export const loadFont = () => Promise.resolve();', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (ASSET_FILE.test(url)) return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(url)};` };
    const tsx = url.endsWith('.tsx');
    if (!tsx && !url.endsWith('.ts')) return nextLoad(url, context);
    const source = readFileSync(fileURLToPath(url), 'utf8');
    // A .ts file Node strips its types from itself, unless it imports from a host.
    if (!tsx && !source.includes('@host/')) return nextLoad(url, context);
    const code = transformSync(source, { loader: tsx ? 'tsx' : 'ts', jsx: 'automatic', format: 'esm', sourcefile: url }).code;
    return { format: 'module', shortCircuit: true, source: withHostPlaceholders(code, url) };
  },
});

/** `code` with each `@host/…` import bound to the host placeholder: `{ a, b as c }` reads a and c off it, a default or namespace is it. */
function withHostPlaceholders(code: string, url: string): string {
  if (!code.includes('"@host/')) return code;
  if (HOST_REEXPORT.test(code)) throw new Error(`${url} re-exports from a host, which Node can't load: import what it uses instead`);
  const bound = code.replace(HOST_SIDE_EFFECT_IMPORT, '').replace(HOST_IMPORT, (_, clause: string) => {
    const named = /\{(.*)\}/.exec(clause)?.[1], whole = clause.replace(/\{.*\}/, '').split(',').map((part) => part.replace(/^\s*\*\s+as\s+/, '').trim()).filter(Boolean);
    const names = named ? `const { ${named.replace(/\bas\b/g, ':')} } = __studioHost;` : '';
    return [...whole.map((name) => `const ${name} = __studioHost;`), names].join(' ');
  });
  return `import { hostPlaceholder as __studioHost } from ${JSON.stringify(HOST_PLACEHOLDER)};\n${bound}`;
}
