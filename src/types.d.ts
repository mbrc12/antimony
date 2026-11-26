declare module '*.epub' {
  const value: number;
  export default value;
}

declare module '*.css';

/* Pattern-pack shape shared by the `hyphenation.*` npm packages. */
interface HypherPatterns {
  id: string;
  leftmin: number;
  rightmin: number;
  patterns: Record<string, string[] | string>;
}

declare module 'hypher' {
  export default class Hypher {
    constructor(patterns: HypherPatterns);
    hyphenate(word: string): string[];
  }
}

declare module 'hyphenation.en-gb' {
  const patterns: HypherPatterns;
  export default patterns;
}
