/**
 * Internal metadata format for parsed ebooks.
 *
 * One BookMeta per book. Everything an EPUB declares that we can hoist has a
 * named field here; anything EPUB-specific we don't model goes to
 * `metadataExtras` verbatim so no information is dropped.
 *
 * All paths (`ResourceRef.path`, `TocNode.path`, ...) are resolved zip entry
 * paths (e.g. "epub/text/chapter-1.xhtml"), independent of any base directory.
 * The `href` as written in the source file is kept alongside for fidelity.
 */

// ---------------------------------------------------------------- resources

export interface ResourceRef {
  /** manifest item id */
  id: string;
  /** href exactly as written in the OPF manifest */
  href: string;
  /** resolved zip entry path */
  path: string;
  /** e.g. "application/xhtml+xml", "image/svg+xml" */
  mediaType: string;
  /** manifest `properties`, split on whitespace */
  properties: string[];
}

export interface SpineItem extends ResourceRef {
  index: number;
  /** spine `linear` attr; absent or "yes" → true, "no" → false */
  linear: boolean;
  /** the manifest entry existed */
  resolved: boolean;
}

// ------------------------------------------------------------------- people

export interface Contributor {
  name: string;
  id?: string;
  sortAs?: string;
  /** MARC relator code, e.g. "aut" (author), "ill" (illustrator), "edt" (editor) */
  role?: string;
  displaySeq?: number;
  /** "alternate-script" refinements (name in another script/language) */
  alternateScripts?: string[];
}

export interface Title {
  value: string;
  /** refinement `title-type`: "main" | "short" | "subtitle" | "collection" | ... */
  type?: string;
  sortAs?: string;
  lang?: string;
  id?: string;
}

export interface Subject {
  value: string;
  authority?: string;
  term?: string;
  /** refinement `schema:genre`, if present */
  genre?: string;
}

export interface CollectionMeta {
  name: string;
  /** e.g. "series", "set" */
  type?: string;
  /** group-position, when the book is numbered in the collection */
  position?: number;
}

export interface Identifier {
  value: string;
  scheme?: string;
  id?: string;
}

export interface BookDate {
  /** raw value as written (ISO 8601 in EPUB 3; free-form in EPUB 2) */
  value: string;
  kind: 'publication' | 'modified' | 'creation' | 'other';
}

// -------------------------------------------------------------------- misc

export interface CoverInfo extends ResourceRef {
  /** how the cover was found */
  source: 'properties' | 'meta' | 'guide' | 'heuristic';
}

export interface MetaProperty {
  property: string;
  value?: string;
  /** refinement target id, without the leading '#' */
  refines?: string;
  scheme?: string;
}

export interface TocNode {
  /** plain text; roman numerals inline, whitespace collapsed */
  label: string;
  /** href as written in the source (nav a@href / NCX content@src) */
  href: string;
  /** resolved zip entry path of the target document */
  path: string;
  /** '#fragment' part of the href, without '#', when present */
  fragment?: string;
  children: TocNode[];
}

export interface Landmark {
  /** nav/EPUB 3: epub:type of the anchor ("toc", "bodymatter", "cover"...).
   *  guide/EPUB 2: reference@type */
  type: string;
  label: string;
  href: string;
  path: string;
  fragment?: string;
}

export interface GuideEntry extends Landmark {
  /** EPUB 2 only; false when derived from an EPUB 3 nav */
  fromGuide: true;
}

// --------------------------------------------------------------------- book

export interface BookMeta {
  format: 'epub';
  /** 2 or 3, from the OPF package version attribute */
  epubVersion: 2 | 3;
  /** raw `version` attribute, e.g. "3.0" */
  packageVersion: string;

  identifier: string | null;
  identifiers: Identifier[];

  titles: Title[];
  languages: string[];
  creators: Contributor[];
  contributors: Contributor[];
  publisher?: string;
  dates: BookDate[];
  description?: string;
  rights?: string;
  subjects: Subject[];
  collections: CollectionMeta[];
  sources: string[];

  cover?: CoverInfo;
  wordCount?: number;

  /** every `<meta property="...">` from the OPF metadata, hoisted or not */
  metadataExtras: MetaProperty[];

  manifest: Record<string, ResourceRef>;
  /** reading order, resolved against the manifest */
  spine: SpineItem[];

  toc: TocNode[];
  /** EPUB 3 nav landmarks, or guide references converted for EPUB 2 */
  landmarks: Landmark[];
  /** EPUB 2 `<guide>` as declared (null for EPUB 3-only books) */
  guide: GuideEntry[] | null;
  pageList: TocNode[];

  /** zip entry path of the EPUB 3 nav document, when present */
  navPath?: string;
  /** zip entry path of the NCX, when present */
  ncxPath?: string;
  /** zip entry path of the OPF */
  opfPath: string;
  /** directory prefix of the OPF within the zip ('' when at the root) */
  rootDir: string;
  /** spine `page-progression-direction`, when declared */
  pageDirection?: 'ltr' | 'rtl';

  zipBytes: number;
  warnings: string[];
}
