import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { browserRuntime, readerRuntimeOptions, type BrowserModule } from '../src/reader/reading-runtime';

const { compileBrowserModule } = require('./reader-browser-transform.cjs') as {
  compileBrowserModule(source: string, filename: string): { code: string; imports: string[] };
};

/** Use the same compiler and module-graph assembly as Metro, without Metro. */
function loadBrowserModule(filename: string, cache = new Map<string, BrowserModule>()): BrowserModule {
  const path = resolve(filename);
  const cached = cache.get(path);
  if (cached) return cached;
  const module: { code: string; dependencies: [string, BrowserModule][] } = { code: '', dependencies: [] };
  cache.set(path, module);
  const compiled = compileBrowserModule(readFileSync(path, 'utf8'), path);
  module.code = compiled.code;
  module.dependencies = compiled.imports.map((name) => [name, loadBrowserModule(resolve(path, '..', `${name}.ts`), cache)]);
  return module;
}

const build = browserRuntime(loadBrowserModule('src/reader/web-runtime/runtime.ts'));
export function readingRuntime(flow: { pageDirection: 'horizontal' | 'vertical'; readingMode?: string; pageTransition?: string }, documentId = ''): string {
  return build(readerRuntimeOptions(flow.pageDirection, documentId));
}
