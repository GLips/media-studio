// murmur128.ts: MurmurHash3's x86 128-bit mix, fed 32-bit words as they're made, alike in Node and the browser. Not
// cryptographic: for identities no one forges (a painting's state keys), where 128 bits make an accidental collision
// negligible and SHA-256's rounds cost a compile seconds.

const C1 = 0x239b961b, C2 = 0xab0e9789, C3 = 0x38b34ae5, C4 = 0xa1e38b93;

const rotl = (x: number, r: number) => (x << r) | (x >>> (32 - r));

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

const hexWord = (word: number) => (word >>> 0).toString(16).padStart(8, '0');

const floats = new Float64Array(1), floatWords = new Int32Array(floats.buffer);

/**
 * A 128-bit hash being fed words: `word` adds one, `text` a string's length and UTF-16 units, `float64` a number's
 * bits. `hex` reads the hash of what it was fed so far and leaves it open for more.
 */
export class Murmur128 {
  private h1 = 0;
  private h2 = 0;
  private h3 = 0;
  private h4 = 0;
  private k1 = 0;
  private k2 = 0;
  private k3 = 0;
  /** Words waiting in k1 to k3 for a block of four. */
  private waiting = 0;
  private words = 0;

  word(word: number): void {
    this.words++;
    switch (this.waiting) {
      case 0: this.k1 = word; this.waiting = 1; return;
      case 1: this.k2 = word; this.waiting = 2; return;
      case 2: this.k3 = word; this.waiting = 3; return;
      default: break;
    }
    this.waiting = 0;
    let k1 = this.k1, k2 = this.k2, k3 = this.k3, k4 = word, h1 = this.h1, h2 = this.h2, h3 = this.h3, h4 = this.h4;
    k1 = Math.imul(rotl(Math.imul(k1, C1), 15), C2);
    h1 ^= k1;
    h1 = (Math.imul(rotl(h1, 19) + h2, 5) + 0x561ccd1b) | 0;
    k2 = Math.imul(rotl(Math.imul(k2, C2), 16), C3);
    h2 ^= k2;
    h2 = (Math.imul(rotl(h2, 17) + h3, 5) + 0x0bcaa747) | 0;
    k3 = Math.imul(rotl(Math.imul(k3, C3), 17), C4);
    h3 ^= k3;
    h3 = (Math.imul(rotl(h3, 15) + h4, 5) + 0x96cd1c35) | 0;
    k4 = Math.imul(rotl(Math.imul(k4, C4), 18), C1);
    h4 ^= k4;
    h4 = (Math.imul(rotl(h4, 13) + h1, 5) + 0x32ac3b17) | 0;
    this.h1 = h1;
    this.h2 = h2;
    this.h3 = h3;
    this.h4 = h4;
  }

  /** `text`'s length, then its UTF-16 units two to a word. */
  text(text: string): void {
    const { length } = text;
    this.word(length);
    let i = 0;
    for (; i + 1 < length; i += 2) this.word(text.charCodeAt(i) | (text.charCodeAt(i + 1) << 16));
    if (i < length) this.word(text.charCodeAt(i));
  }

  /** `value`'s float64 bits, two words. */
  float64(value: number): void {
    floats[0] = value;
    this.word(floatWords[0]);
    this.word(floatWords[1]);
  }

  /** The hash of every word fed so far, 32 hex digits; more may be fed after. */
  hex(): string {
    let h1 = this.h1, h2 = this.h2, h3 = this.h3, h4 = this.h4;
    // The tail: the words short of a block, mixed into their lanes as MurmurHash3 mixes a short block.
    if (this.waiting >= 3) h3 ^= Math.imul(rotl(Math.imul(this.k3, C3), 17), C4);
    if (this.waiting >= 2) h2 ^= Math.imul(rotl(Math.imul(this.k2, C2), 16), C3);
    if (this.waiting >= 1) h1 ^= Math.imul(rotl(Math.imul(this.k1, C1), 15), C2);
    const bytes = this.words * 4;
    h1 ^= bytes;
    h2 ^= bytes;
    h3 ^= bytes;
    h4 ^= bytes;
    h1 = (h1 + h2 + h3 + h4) | 0;
    h2 = (h2 + h1) | 0;
    h3 = (h3 + h1) | 0;
    h4 = (h4 + h1) | 0;
    h1 = fmix(h1);
    h2 = fmix(h2);
    h3 = fmix(h3);
    h4 = fmix(h4);
    h1 = (h1 + h2 + h3 + h4) | 0;
    h2 = (h2 + h1) | 0;
    h3 = (h3 + h1) | 0;
    h4 = (h4 + h1) | 0;
    return hexWord(h1) + hexWord(h2) + hexWord(h3) + hexWord(h4);
  }
}

/** A Murmur128 fed nothing yet. */
export const createMurmur128 = () => new Murmur128();

/** The hash of `parts`, each fed as text (Murmur128's `text`), so no two lists of parts share their words. */
export function textsMurmur128Hex(...parts: readonly string[]): string {
  const hash = new Murmur128();
  for (const part of parts) hash.text(part);
  return hash.hex();
}
