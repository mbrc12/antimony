import config from '@/theme/config.json';
import type { ReaderOptions } from './web-runtime/runtime';

export type { ReadingProgress } from './web-runtime/runtime';

export interface BrowserModule {
  code: string;
  dependencies: readonly (readonly [string, BrowserModule])[];
}

/** Compile the Metro module graph into a self-contained browser entry point. */
export function browserRuntime(entry: BrowserModule): (options: ReaderOptions) => string {
  if (!entry || typeof entry.code !== 'string' || !Array.isArray(entry.dependencies)) {
    throw new Error('The reader runtime was not compiled. Restart the Expo server to reload its Metro configuration.');
  }
  const ids = new Map<BrowserModule, number>();
  const modules: string[] = [];
  function add(module: BrowserModule): number {
    const existing = ids.get(module);
    if (existing !== undefined) return existing;
    const id = modules.length;
    ids.set(module, id);
    modules.push('');
    const imports = Object.fromEntries(module.dependencies.map(([name, dependency]) => [name, add(dependency)]));
    modules[id] = `[function(exports,require){\n${module.code}\n},${JSON.stringify(imports)}]`;
    return id;
  }
  const root = add(entry);
  const source = `const modules=[${modules.join(',')}], cache=[];
function load(id){
  if(cache[id])return cache[id];
  const [factory,imports]=modules[id], exports=cache[id]={};
  factory(exports,name=>load(imports[name]));
  return exports;
}`;
  return (options) => `(()=>{${source}\nload(${root}).installReader(${JSON.stringify(options)});})();`
    .replace(/<(?=\/script|!--)/gi, '\\x3c');
}

export function readerRuntimeOptions(
  pageDirection: ReaderOptions['pageDirection'],
  documentId = '',
  initialChapter?: number,
): ReaderOptions {
  return {
    pageDirection, documentId, initialChapter,
    boundaryDurationMs: config.reader.chapterBoundaryDurationMs,
    boundaryIndicatorDelayFraction: config.reader.chapterBoundaryIndicatorDelayFraction,
    boundaryPauseMs: config.reader.chapterBoundaryPauseMs,
    ...config.pagination,
  };
}
