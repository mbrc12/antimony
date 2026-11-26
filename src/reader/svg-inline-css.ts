/**
 * Fold an SVG's own CSS into presentation attributes.
 *
 * react-native-svg ignores `<style>` blocks, so a cover whose fill colors live
 * in CSS (Standard Ebooks covers do exactly this: white title paths on a
 * translucent black box) renders every path in the default black. This shim
 * handles the simple element and `.class` selectors those files use and drops
 * the stylesheet. It is not a CSS engine: unsupported selectors are ignored,
 * including at-rules.
 */
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const RULE = /([^{}]+)\{([^}]*)\}/g;
const PROPERTY = /([-a-zA-Z]+)\s*:\s*([^;]+)/g;

type Declarations = Record<string, string>;

interface RuleSet {
  /** element name (lowercase) → declarations */
  elements: Map<string, Declarations>;
  /** class name → declarations */
  classes: Map<string, Declarations>;
}

export function inlineSvgStyleCss(xml: string): string {
  let css = '';
  const stripped = xml.replace(STYLE_BLOCK, (_block, body: string) => {
    css += body;
    return '';
  });
  if (!css.trim()) return xml;

  const rules = parseRules(css);
  if (!rules) return stripped;

  const withAttributes = stripped.replace(
    /<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
    (tag, name: string, rest: string) => {
      const declarations: Declarations = {
        ...rules.elements.get(name.toLowerCase()),
        ...classDeclarations(rules, rest),
      };
      if (!Object.keys(declarations).length) return tag;
      // Attributes must land before the self-closing slash.
      const selfClosing = /\/\s*$/.test(rest);
      const body = selfClosing ? rest.replace(/\/\s*$/, '') : rest;
      return `<${name}${body}${attributesFor(declarations, body)}${selfClosing ? '/' : ''}>`;
    },
  );

  // The <title> is metadata, not artwork.
  return withAttributes.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '');
}

function parseRules(css: string): RuleSet | undefined {
  const elements = new Map<string, Declarations>();
  const classes = new Map<string, Declarations>();
  let found = 0;
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  for (const rule of withoutComments.matchAll(RULE)) {
    const selector = rule[1].trim();
    if (!selector || selector.startsWith('@')) continue;
    const declarations = parseDeclarations(rule[2]);
    if (!Object.keys(declarations).length) continue;

    for (const part of selector.split(',')) {
      const target = part.trim();
      if (/^[a-zA-Z][\w-]*$/.test(target)) {
        elements.set(target.toLowerCase(), { ...elements.get(target.toLowerCase()), ...declarations });
        found++;
      } else if (/^\.[\w-]+$/.test(target)) {
        const name = target.slice(1);
        classes.set(name, { ...classes.get(name), ...declarations });
        found++;
      }
    }
  }
  return found ? { elements, classes } : undefined;
}

function parseDeclarations(body: string): Declarations {
  const declarations: Declarations = {};
  for (const property of body.matchAll(PROPERTY)) {
    const name = property[1].trim();
    // Selectors that only react-native-svg would need to interpret are skipped.
    if (!/^(fill|fill-opacity|stroke|stroke-width|stroke-opacity|opacity|font-size|font-weight|font-family|letter-spacing|text-anchor|display)$/.test(name)) continue;
    declarations[name] = property[2].trim();
  }
  return declarations;
}

function classDeclarations(rules: RuleSet, attributes: string): Declarations {
  const match = /class\s*=\s*["']([^"']*)["']/.exec(attributes);
  if (!match) return {};
  const merged: Declarations = {};
  for (const name of match[1].split(/\s+/)) {
    const declarations = rules.classes.get(name);
    if (declarations) Object.assign(merged, declarations);
  }
  return merged;
}

/** Only add attributes the element does not already set inline. */
function attributesFor(declarations: Declarations, attributes: string): string {
  let out = '';
  for (const [name, value] of Object.entries(declarations)) {
    const present = new RegExp(`\\s${name}\\s*=`, 'i').test(attributes);
    if (!present) out += ` ${name}="${value}"`;
  }
  return out;
}
