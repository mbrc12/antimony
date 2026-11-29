/**
 * Parse an EPUB and print the resulting BookMeta.
 *
 * Usage: bun run scripts/parse-epub.ts <book.epub> [--full]
 *
 * ABSOLUTE RULE: only run this against books in sample_books/.
 * Never point it at files outside this project's fixture folder.
 */
import { readFileSync } from 'node:fs';
import { parseEpub } from '../src/epub/index';

const args = process.argv.slice(2);
const file = args[0];
const full = args.includes('--full');

if (!file) {
  console.error('usage: bun run scripts/parse-epub.ts <book.epub> [--full]');
  process.exit(1);
}

const data = new Uint8Array(readFileSync(file));
const meta = parseEpub(data);

if (full) {
  console.log(JSON.stringify(meta, null, 2));
  process.exit(0);
}

const mainTitle = meta.titles.find((t) => t.type === 'main') ?? meta.titles[0];
const shortTitle = meta.titles.find((t) => t.type === 'short');

console.log(`file            : ${file}`);
console.log(`epub version    : ${meta.packageVersion} (v${meta.epubVersion})`);
console.log(`identifier      : ${meta.identifier}`);
console.log(`title (main)    : ${mainTitle?.value ?? '(none)'}`);
if (shortTitle) console.log(`title (short)   : ${shortTitle.value}`);
console.log(`languages       : ${meta.languages.join(', ') || '(none)'}`);
for (const c of meta.creators) {
  console.log(
    `creator         : ${c.name}${c.role ? ` [${c.role}]` : ''}${c.sortAs ? ` (sort: ${c.sortAs})` : ''}`,
  );
}
for (const c of meta.contributors) {
  console.log(`contributor     : ${c.name}${c.role ? ` [${c.role}]` : ''}`);
}
if (meta.publisher) console.log(`publisher       : ${meta.publisher}`);
for (const d of meta.dates) console.log(`date            : ${d.value} (${d.kind})`);
console.log(`subjects        : ${meta.subjects.map((s) => s.value).join(' | ') || '(none)'}`);
for (const c of meta.collections) {
  console.log(`collection      : ${c.name}${c.position ? ` #${c.position}` : ''}`);
}
if (meta.wordCount !== undefined) console.log(`word count      : ${meta.wordCount}`);
if (meta.description) {
  console.log(`description     : ${meta.description.slice(0, 120).trim()}…`);
}
if (meta.cover) {
  console.log(`cover           : ${meta.cover.path} [via ${meta.cover.source}]`);
}

interface CountableNode {
  children: CountableNode[];
}

const count = (nodes: CountableNode[]): number =>
  nodes.reduce((total, node) => total + 1 + count(node.children), 0);

console.log(`manifest items  : ${Object.keys(meta.manifest).length}`);
console.log(`spine items     : ${meta.spine.length} (linear: ${meta.spine.filter((s) => s.linear).length})`);
console.log(`unresolved idrefs: ${meta.spine.filter((s) => !s.resolved).length}`);
console.log(`toc entries     : ${count(meta.toc)}`);
console.log(`landmarks       : ${meta.landmarks.map((l) => l.type).join(', ') || '(none)'}`);
console.log(`page-list       : ${meta.pageList.length}`);
console.log(`guide entries   : ${meta.guide?.length ?? 0}`);
console.log(`metadata extras : ${meta.metadataExtras.length}`);
console.log(`warnings        : ${meta.warnings.length}`);
for (const w of meta.warnings) console.log(`  ! ${w}`);

console.log('\nspine order:');
for (const s of meta.spine.slice(0, 8)) {
  console.log(`  ${String(s.index).padStart(2)} ${s.path}${s.linear ? '' : ' (non-linear)'}`);
}
if (meta.spine.length > 8) console.log(`  … +${meta.spine.length - 8} more`);

console.log('\ntoc (top level):');
for (const t of meta.toc.slice(0, 8)) {
  console.log(`  ${t.label}  →  ${t.path}${t.fragment ? `#${t.fragment}` : ''} (${t.children.length} children)`);
}
if (meta.toc.length > 8) console.log(`  … +${meta.toc.length - 8} more`);
