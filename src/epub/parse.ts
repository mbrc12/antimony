/**
 * EPUB → BookMeta parser.
 *
 * Pure TypeScript: no React Native imports, runs under Bun (tests/scripts)
 * and in the app. Input is the raw epub bytes.
 *
 * Pipeline:
 *   unzip → container.xml → OPF (metadata / manifest / spine)
 *   → EPUB 3 nav (toc / landmarks / page-list) with NCX fallback
 *   → guide (EPUB 2) → cover detection
 *
 * Policy: never throw on recoverable weirdness — record a warning and
 * continue. Throw only when there is nothing to build a book from
 * (missing container.xml / OPF).
 */

import { unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { parse as parseHtml } from 'parse5';
import type {
  BookMeta,
  CollectionMeta,
  Contributor,
  CoverInfo,
  GuideEntry,
  Identifier,
  Landmark,
  MetaProperty,
  ResourceRef,
  SpineItem,
  Subject,
  Title,
  TocNode,
} from './types';

// ------------------------------------------------------------- fxp options

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  // dc:title / opf:event / epub:type → title / event / type
  removeNSPrefix: true,
  // keep everything as strings; we interpret
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
});

// fxp's tree shape is inherently dynamic; boundary parsing is the one place
// `any` is cheaper than fighting unknown-index chains
/* eslint-disable @typescript-eslint/no-explicit-any */
type Fxp = Record<string, any>;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/** Concatenate all text under an fxp node (attributes excluded). */
function fxpText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(fxpText).join('');
  if (v && typeof v === 'object') {
    let out = '';
    for (const [k, val] of Object.entries(v as Fxp)) {
      if (!k.startsWith('@_')) out += fxpText(val);
    }
    return out;
  }
  return '';
}

function attr(o: Fxp | undefined, name: string): string | undefined {
  const v = o?.['@_' + name];
  return typeof v === 'string' ? v : undefined;
}

/** Space-separated manifest `properties` attr → list. */
function propList(v: unknown): string[] {
  return typeof v === 'string' ? v.trim().split(/\s+/).filter(Boolean) : [];
}

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

// ------------------------------------------------------------------ paths

/**
 * Resolve an href written in the OPF/nav/NCX/guide to a zip entry path.
 * Relative to `baseDir` (the OPF's directory inside the zip).
 * Exported for the image planner and future content parsing.
 */
export function resolvePath(baseDir: string, href: string): string {
  let clean = href.split('#')[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // malformed %-escape: keep as written
  }
  const parts = baseDir ? baseDir.split('/') : [];
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

function splitFragment(href: string): { file: string; fragment?: string } {
  const i = href.indexOf('#');
  return i === -1 ? { file: href } : { file: href.slice(0, i), fragment: href.slice(i + 1) };
}

// ----------------------------------------------------------- parse5 helpers

interface P5Node {
  nodeName: string;
  tagName?: string;
  value?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: P5Node[];
}

function p5Attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function p5Elements(node: P5Node, tagName: string): P5Node[] {
  return (node.childNodes ?? []).filter((c) => c.tagName === tagName);
}

/** First descendant matching `tagName`, without descending into `stopAt`. */
function p5Find(node: P5Node, tagName: string, stopAt?: string): P5Node | undefined {
  for (const child of node.childNodes ?? []) {
    if (stopAt && child.tagName === stopAt) continue;
    if (child.tagName === tagName) return child;
    const found = p5Find(child, tagName, stopAt);
    if (found) return found;
  }
  return undefined;
}

function p5Text(node: P5Node): string {
  if (node.nodeName === '#text') return node.value ?? '';
  return (node.childNodes ?? []).map(p5Text).join('');
}

// ---------------------------------------------------------- refinements

/**
 * refines map: id (without '#') → { property → [values] }
 * Also the genre map: subject id → schema:genre values.
 */
interface Refinements {
  props: Map<string, Map<string, string[]>>;
}

function buildRefinements(metas: Fxp[]): Refinements {
  const props = new Map<string, Map<string, string[]>>();
  for (const m of metas) {
    const refines = attr(m, 'refines');
    const property = attr(m, 'property');
    if (!refines || !property) continue;
    const id = refines.replace(/^#/, '');
    let entry = props.get(id);
    if (!entry) {
      entry = new Map();
      props.set(id, entry);
    }
    const list = entry.get(property) ?? [];
    list.push(collapse(fxpText(m)));
    entry.set(property, list);
  }
  return { props };
}

function refined(r: Refinements, id: string | undefined, property: string): string | undefined {
  if (!id) return undefined;
  const v = r.props.get(id)?.get(property);
  return v && v.length ? v[0] : undefined;
}

function refinedAll(r: Refinements, id: string | undefined, property: string): string[] {
  if (!id) return [];
  return r.props.get(id)?.get(property) ?? [];
}

// ------------------------------------------------------------- contributors

function parseContributors(
  raw: Fxp[] | undefined,
  r: Refinements,
): Contributor[] {
  return asArray(raw).map((c) => {
    const id = attr(c, 'id');
    const sortAs = refined(r, id, 'file-as');
    const role = refined(r, id, 'role');
    const seq = refined(r, id, 'display-seq');
    const alternateScripts = refinedAll(r, id, 'alternate-script');
    const out: Contributor = { name: collapse(fxpText(c)), id };
    if (sortAs) out.sortAs = sortAs;
    if (role) out.role = role;
    if (seq) out.displaySeq = Number.parseInt(seq, 10);
    if (alternateScripts.length) out.alternateScripts = alternateScripts;
    return out;
  });
}

// ------------------------------------------------------------------ nav (EPUB 3)

interface NavParseResult {
  toc: TocNode[];
  landmarks: Landmark[];
  pageList: TocNode[];
}

function olToToc(ol: P5Node | undefined, rootDir: string): TocNode[] {
  if (!ol) return [];
  const out: TocNode[] = [];
  for (const li of p5Elements(ol, 'li')) {
    // anchor: search li children but never inside the nested <ol>
    const a = p5Find(li, 'a', 'ol') ?? p5Find(li, 'span', 'ol');
    if (!a) continue;
    const href = p5Attr(a, 'href') ?? '';
    const { file, fragment } = splitFragment(href);
    const nested = p5Elements(li, 'ol')[0];
    out.push({
      label: collapse(p5Text(a)),
      href,
      path: resolvePath(rootDir, file),
      fragment,
      children: olToToc(nested, rootDir),
    });
  }
  return out;
}

function navToLandmarks(nav: P5Node, rootDir: string): Landmark[] {
  const ol = p5Find(nav, 'ol');
  if (!ol) return [];
  const out: Landmark[] = [];
  for (const li of p5Elements(ol, 'li')) {
    const a = p5Find(li, 'a', 'ol');
    if (!a) continue;
    const href = p5Attr(a, 'href') ?? '';
    const { file, fragment } = splitFragment(href);
    out.push({
      type: p5Attr(a, 'epub:type') ?? '',
      label: collapse(p5Text(a)),
      href,
      path: resolvePath(rootDir, file),
      fragment,
    });
  }
  return out;
}

function parseNavDoc(html: string, rootDir: string, navPath: string, warnings: string[]): NavParseResult {
  const result: NavParseResult = { toc: [], landmarks: [], pageList: [] };
  const doc = parseHtml(html) as unknown as P5Node;
  const navs: P5Node[] = [];
  const collect = (node: P5Node): void => {
    if (node.tagName === 'nav') navs.push(node);
    for (const child of node.childNodes ?? []) collect(child);
  };
  collect(doc);

  if (!navs.length) {
    warnings.push(`${navPath}: no <nav> elements found`);
    return result;
  }

  const byType = (t: string): P5Node | undefined =>
    navs.find((n) => (p5Attr(n, 'epub:type') ?? '').trim().split(/\s+/).includes(t));

  // Spec: the first nav without an epub:type counts as the TOC.
  const tocNav =
    byType('toc') ?? navs.find((n) => !p5Attr(n, 'epub:type'));
  if (tocNav) result.toc = olToToc(p5Find(tocNav, 'ol'), rootDir);
  else warnings.push(`${navPath}: no toc nav`);

  const lmNav = byType('landmarks');
  if (lmNav) result.landmarks = navToLandmarks(lmNav, rootDir);

  const plNav = byType('page-list');
  if (plNav) result.pageList = olToToc(p5Find(plNav, 'ol'), rootDir);

  return result;
}

// ------------------------------------------------------------------ NCX (EPUB 2)

function ncxToToc(navPoint: unknown, rootDir: string): TocNode[] {
  return asArray(navPoint as Fxp | Fxp[] | undefined).map((pt) => {
    const label = collapse(fxpText((pt as Fxp).navLabel));
    const src = attr((pt as Fxp).content as Fxp, 'src') ?? '';
    const { file, fragment } = splitFragment(src);
    return {
      label,
      href: src,
      path: resolvePath(rootDir, file),
      fragment,
      children: ncxToToc((pt as Fxp).navPoint, rootDir),
    };
  });
}

// ------------------------------------------------------------------- cover

function findCover(
  manifest: Record<string, ResourceRef>,
  metas: Fxp[],
  guide: GuideEntry[],
  warnings: string[],
): CoverInfo | undefined {
  const asCover = (ref: ResourceRef, source: CoverInfo['source']): CoverInfo => ({
    ...ref,
    source,
  });

  // 1. EPUB 3: manifest item with properties="cover-image"
  const byProps = Object.values(manifest).find((r) =>
    r.properties.includes('cover-image'),
  );
  if (byProps) return asCover(byProps, 'properties');

  // 2. EPUB 2: <meta name="cover" content="<manifest id>"/>
  const named = metas.find((m) => attr(m, 'name') === 'cover');
  const namedId = named ? attr(named, 'content') : undefined;
  if (namedId && manifest[namedId]) return asCover(manifest[namedId], 'meta');

  // 3. guide reference type="cover" → manifest item by path
  const guideCover = guide.find((g) => g.type === 'cover');
  if (guideCover) {
    const byPath = Object.values(manifest).find((r) => r.path === guideCover.path);
    if (byPath) return asCover(byPath, 'guide');
  }

  // 4. heuristic: an image whose id/path mentions "cover"
  const heur = Object.values(manifest).find(
    (r) =>
      r.mediaType.startsWith('image/') && /(^|[^a-z])cover([^a-z]|$)/i.test(`${r.id} ${r.path}`),
  );
  if (heur) {
    warnings.push(`cover found by heuristic: ${heur.path}`);
    return asCover(heur, 'heuristic');
  }

  warnings.push('no cover found');
  return undefined;
}

// ------------------------------------------------------------------- main

export function parseEpub(data: Uint8Array): BookMeta {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid zip data') {
      throw new Error('This EPUB may be incomplete or damaged. Download it again and retry.');
    }
    throw error;
  }
  return parseEpubFiles(files, data.byteLength);
}

/** Parse entries already extracted by the caller, without unzipping again. */
export function parseEpubFiles(files: Record<string, Uint8Array>, zipBytes: number): BookMeta {
  const warnings: string[] = [];
  const mimetypeEntry = files['mimetype'];
  if (!mimetypeEntry || decodeText(mimetypeEntry).trim() !== 'application/epub+zip') {
    warnings.push('mimetype entry missing or wrong (book may still be readable)');
  }

  // ---- container.xml → OPF path
  const containerBytes = files['META-INF/container.xml'];
  if (!containerBytes) throw new Error('missing META-INF/container.xml — not an EPUB');
  const container = xml.parse(decodeText(containerBytes)) as Fxp;
  const rootfiles = asArray(container?.container?.rootfiles?.rootfile as Fxp);
  if (!rootfiles.length) throw new Error('container.xml declares no rootfiles');
  const chosen =
    rootfiles.find((rf) => attr(rf, 'media-type') === 'application/oebps-package+xml') ??
    rootfiles[0];
  const opfPath = attr(chosen, 'full-path');
  if (!opfPath || !files[opfPath]) {
    throw new Error(`OPF not found in zip (container says: ${opfPath ?? '<none>'})`);
  }
  const rootDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

  // ---- OPF
  const pkg = (xml.parse(decodeText(files[opfPath])) as Fxp).package as Fxp | undefined;
  if (!pkg) throw new Error(`${opfPath}: no <package> element`);
  const packageVersion = attr(pkg, 'version') ?? '';
  const epubVersion = packageVersion.startsWith('3') ? 3 : 2;
  const uniqueIdAttr = attr(pkg, 'unique-identifier');

  const md = (pkg.metadata ?? {}) as Fxp;
  const metas = asArray(md.meta as Fxp);
  const r = buildRefinements(metas);

  // ---- metadata: titles
  const titles: Title[] = asArray(md.title as Fxp).map((t) => {
    const id = attr(t, 'id');
    const out: Title = { value: collapse(fxpText(t)), id };
    const type = refined(r, id, 'title-type');
    const sortAs = refined(r, id, 'file-as');
    const lang = attr(t, 'lang'); // was xml:lang
    if (type) out.type = type;
    if (sortAs) out.sortAs = sortAs;
    if (lang) out.lang = lang;
    return out;
  });

  // ---- identifiers
  const identifiers: Identifier[] = asArray(md.identifier as Fxp).map((i) => {
    const out: Identifier = { value: collapse(fxpText(i)) };
    const scheme = attr(i, 'scheme');
    const id = attr(i, 'id');
    if (scheme) out.scheme = scheme;
    if (id) out.id = id;
    return out;
  });
  const primaryIdentifier =
    identifiers.find((i) => i.id && i.id === uniqueIdAttr) ?? identifiers[0] ?? null;

  // ---- dates: dc:date (+ opf:event) and EPUB 3 dcterms:modified
  const dates: BookMeta['dates'] = [];
  for (const d of asArray(md.date as Fxp)) {
    const raw = collapse(fxpText(d));
    if (!raw) continue;
    const event = attr(d, 'event'); // EPUB 2 opf:event
    const kind = event === 'creation' ? 'creation' : event === 'publication' ? 'publication' : 'publication';
    dates.push({ value: raw, kind: event && kind === 'publication' ? 'publication' : kind });
  }
  const modified = metas.find((m) => attr(m, 'property') === 'dcterms:modified');
  if (modified) dates.push({ value: collapse(fxpText(modified)), kind: 'modified' });

  // ---- subjects (+ authority/term/genre refinements)
  const subjects: Subject[] = asArray(md.subject as Fxp).map((s) => {
    const id = attr(s, 'id');
    const out: Subject = { value: collapse(fxpText(s)) };
    const authority = refined(r, id, 'authority');
    const term = refined(r, id, 'term');
    const genre = refined(r, id, 'schema:genre');
    if (authority) out.authority = authority;
    if (term) out.term = term;
    if (genre) out.genre = genre;
    return out;
  });

  // ---- collections (belongs-to-collection + refinements)
  const collections: CollectionMeta[] = metas
    .filter((m) => attr(m, 'property') === 'belongs-to-collection')
    .map((m) => {
      const id = attr(m, 'id');
      const out: CollectionMeta = { name: collapse(fxpText(m)) };
      const type = refined(r, id, 'collection-type');
      const pos = refined(r, id, 'group-position');
      if (type) out.type = type;
      if (pos) {
        const n = Number.parseFloat(pos);
        if (!Number.isNaN(n)) out.position = n;
      }
      return out;
    });

  // ---- every property meta, verbatim, so nothing is lost
  const metadataExtras: MetaProperty[] = metas
    .filter((m) => attr(m, 'property'))
    .map((m) => {
      const out: MetaProperty = {
        property: attr(m, 'property') as string,
        value: collapse(fxpText(m)),
      };
      const refines = attr(m, 'refines');
      const scheme = attr(m, 'scheme');
      if (refines) out.refines = refines.replace(/^#/, '');
      if (scheme) out.scheme = scheme;
      return out;
    });

  const wordCountMeta = metadataExtras.find(
    (e) => e.property === 'schema:wordCount' && e.value,
  );
  const wordCount = wordCountMeta ? Number.parseInt(wordCountMeta.value as string, 10) : undefined;

  // ---- manifest
  const manifest: Record<string, ResourceRef> = {};
  for (const it of asArray(pkg.manifest?.item as Fxp)) {
    const id = attr(it, 'id');
    const href = attr(it, 'href');
    if (!id || !href) {
      warnings.push(`manifest item without id or href: ${JSON.stringify(attr(it, 'id'))}`);
      continue;
    }
    manifest[id] = {
      id,
      href,
      path: resolvePath(rootDir, href),
      mediaType: attr(it, 'media-type') ?? '',
      properties: propList(attr(it, 'properties')),
    };
  }

  // ---- spine
  const spineRaw = pkg.spine as Fxp | undefined;
  const spine: SpineItem[] = asArray(spineRaw?.itemref as Fxp).map((ir, index) => {
    const idref = attr(ir, 'idref') ?? '';
    const linear = attr(ir, 'linear') !== 'no';
    const ref = manifest[idref];
    if (!ref) {
      warnings.push(`spine idref not in manifest: ${idref}`);
      return {
        id: idref,
        idref,
        href: '',
        path: '',
        mediaType: '',
        properties: [],
        index,
        linear,
        resolved: false,
      } as SpineItem;
    }
    return { ...ref, idref, index, linear, resolved: true };
  });
  if (!spine.length) warnings.push('spine is empty — nothing to read');
  const pageDirection =
    attr(spineRaw, 'page-progression-direction') === 'rtl' ? 'rtl' : undefined;

  // ---- TOC: EPUB 3 nav, else NCX
  let toc: TocNode[] = [];
  let landmarks: Landmark[] = [];
  let pageList: TocNode[] = [];
  let navPath: string | undefined;

  const navRef = Object.values(manifest).find((x) => x.properties.includes('nav'));
  if (navRef && files[navRef.path]) {
    navPath = navRef.path;
    const navResult = parseNavDoc(
      decodeText(files[navRef.path]),
      rootDir,
      navRef.path,
      warnings,
    );
    toc = navResult.toc;
    landmarks = navResult.landmarks;
    pageList = navResult.pageList;
  } else {
    warnings.push('no EPUB 3 nav document');
  }

  let ncxPath: string | undefined;
  const ncxId = attr(spineRaw, 'toc'); // EPUB 3 books may still point at an NCX
  const ncxRef =
    (ncxId ? manifest[ncxId] : undefined) ??
    Object.values(manifest).find((x) => x.mediaType === 'application/x-dtbncx+xml');
  if (ncxRef && files[ncxRef.path]) {
    ncxPath = ncxRef.path;
    if (!toc.length) {
      const ncx = xml.parse(decodeText(files[ncxRef.path])) as Fxp;
      toc = ncxToToc(ncx?.ncx?.navMap?.navPoint, rootDir);
      if (!toc.length) warnings.push(`${ncxPath}: NCX parse produced no toc entries`);
    }
  } else if (!toc.length) {
    warnings.push('no usable TOC source (neither nav nor NCX)');
  }

  // ---- guide (EPUB 2; may coexist with nav)
  const guideEntries: GuideEntry[] | null = pkg.guide
    ? asArray((pkg.guide as Fxp).reference as Fxp).flatMap((ref): GuideEntry[] => {
        const href = attr(ref, 'href') ?? '';
        if (!href) return [];
        const { file, fragment } = splitFragment(href);
        return [
          {
            type: attr(ref, 'type') ?? '',
            label: attr(ref, 'title') ?? '',
            href,
            path: resolvePath(rootDir, file),
            fragment,
            fromGuide: true,
          },
        ];
      })
    : null;
  if (!landmarks.length && guideEntries?.length) {
    landmarks = guideEntries.map(({ fromGuide: _fromGuide, ...lm }) => lm);
  }

  // ---- cover
  const cover = findCover(manifest, metas, guideEntries ?? [], warnings);

  // ---- assemble
  return {
    format: 'epub',
    epubVersion: epubVersion as 2 | 3,
    packageVersion,
    identifier: primaryIdentifier ? primaryIdentifier.value : null,
    identifiers,
    titles,
    languages: asArray(md.language as Fxp).map((l) => collapse(fxpText(l))).filter(Boolean),
    creators: parseContributors(md.creator as Fxp[] | undefined, r),
    contributors: parseContributors(md.contributor as Fxp[] | undefined, r),
    publisher: md.publisher ? collapse(fxpText(md.publisher)) || undefined : undefined,
    dates,
    description: md.description ? collapse(fxpText(md.description)) || undefined : undefined,
    rights: md.rights ? collapse(fxpText(md.rights)) || undefined : undefined,
    subjects,
    collections,
    sources: asArray(md.source as Fxp).map((s) => collapse(fxpText(s))).filter(Boolean),
    cover,
    wordCount: wordCount && !Number.isNaN(wordCount) ? wordCount : undefined,
    metadataExtras,
    manifest,
    spine,
    toc,
    landmarks,
    guide: guideEntries,
    pageList,
    navPath,
    ncxPath,
    opfPath,
    rootDir,
    pageDirection,
    zipBytes,
    warnings,
  };
}
