/**
 * QR codes for the phone links (Options → Phone and screens), after ISO/IEC 18004: byte mode, error correction M,
 * versions 1 to 10 (up to 213 bytes). Made here and nowhere else: the link carries this PC's access key, so it never
 * goes to an outside service.
 */

/** Per version (index 1 to 10), error correction M: check bytes per block, and blocks. */
const CHECK_BYTES = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const MAX_VERSION = 10;
/** The centres of the small alignment squares, per version. */
const ALIGN: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const sizeOf = (version: number): number => 17 + 4 * version;

/** The modules left for data and check bits once the patterns are drawn. */
function dataModules(version: number): number {
  const size = sizeOf(version);
  const align = ALIGN[version]!.length;
  // Everything, less the finders with their format strips, the timing lines, the alignment squares and the version.
  let n = size * size - 3 * 64 - 31 - 2 * (size - 16);
  if (align) n -= 25 * (align * align - 3) - 10 * (align - 2);
  if (version >= 7) n -= 36;
  return n;
}

const totalBytes = (version: number): number => dataModules(version) >> 3;
const dataBytes = (version: number): number => totalBytes(version) - CHECK_BYTES[version]! * BLOCKS[version]!;

/** Multiplication in GF(256) with the standard's polynomial. */
function gfMul(a: number, b: number): number {
  let r = 0;
  for (let i = 7; i >= 0; i--) {
    r = (r << 1) ^ ((r >>> 7) * 0x11d);
    r ^= ((b >>> i) & 1) * a;
  }
  return r;
}

/** The Reed-Solomon check bytes of one block. */
function checkBytes(data: readonly number[], count: number): number[] {
  const divisor = new Array<number>(count).fill(0);
  divisor[count - 1] = 1;
  let root = 1;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      divisor[j] = gfMul(divisor[j]!, root);
      if (j + 1 < count) divisor[j]! ^= divisor[j + 1]!;
    }
    root = gfMul(root, 2);
  }
  const rest = new Array<number>(count).fill(0);
  for (const b of data) {
    const factor = b ^ rest.shift()!;
    rest.push(0);
    for (let i = 0; i < count; i++) rest[i]! ^= gfMul(divisor[i]!, factor);
  }
  return rest;
}

/** The text as data bytes: mode, length, text, end, padding. */
function encodeText(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const room = dataBytes(version) * 8;
  push(0, Math.min(4, room - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; out.length < dataBytes(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** The data split into blocks, each with its check bytes, and the blocks' bytes taken in turn. */
function interleave(data: readonly number[], version: number): number[] {
  const blocks = BLOCKS[version]!;
  const check = CHECK_BYTES[version]!;
  const all = totalBytes(version);
  const short = Math.floor(all / blocks) - check;
  const longer = blocks - (all % blocks);
  const parts: { data: number[]; check: number[] }[] = [];
  for (let i = 0, k = 0; i < blocks; i++) {
    const part = data.slice(k, k + short + (i < longer ? 0 : 1));
    k += part.length;
    parts.push({ data: part, check: checkBytes(part, check) });
  }
  const out: number[] = [];
  for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.data.length) out.push(p.data[i]!);
  for (let i = 0; i < check; i++) for (const p of parts) out.push(p.check[i]!);
  return out;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

class Grid {
  readonly dark: boolean[][];
  readonly fixed: boolean[][];
  readonly size: number;
  constructor(size: number) {
    this.size = size;
    this.dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }
  set(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.dark[y]![x] = dark;
    this.fixed[y]![x] = true;
  }
}

/** A square ring pattern around a centre: `reach` modules out, light where the distance is one of `light`. */
function rings(g: Grid, cx: number, cy: number, reach: number, light: readonly number[]): void {
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) g.set(cx + dx, cy + dy, !light.includes(Math.max(Math.abs(dx), Math.abs(dy))));
}

function drawFormat(g: Grid, mask: number): void {
  // Error correction M is 0 in the format's first two bits, so the data is the mask alone.
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((mask << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const s = g.size;
  for (let i = 0; i <= 5; i++) g.set(8, i, bit(i));
  g.set(8, 7, bit(6));
  g.set(8, 8, bit(7));
  g.set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) g.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) g.set(s - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) g.set(8, s - 15 + i, bit(i));
  g.set(8, s - 8, true);
}

function drawPatterns(g: Grid, version: number): void {
  const s = g.size;
  for (let i = 0; i < s; i++) {
    g.set(6, i, i % 2 === 0);
    g.set(i, 6, i % 2 === 0);
  }
  for (const [x, y] of [
    [3, 3],
    [s - 4, 3],
    [3, s - 4],
  ] as const)
    rings(g, x, y, 4, [2, 4]);
  const at = ALIGN[version]!;
  const last = at.length - 1;
  at.forEach((x, i) =>
    at.forEach((y, j) => {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!onFinder) rings(g, x, y, 2, [1]);
    }),
  );
  drawFormat(g, 0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = s - 11 + (i % 3);
      const b = Math.floor(i / 3);
      g.set(a, b, dark);
      g.set(b, a, dark);
    }
  }
}

/** The bytes laid in two-module columns from the right, up and down in turn. */
function drawBytes(g: Grid, bytes: readonly number[]): void {
  const s = g.size;
  let i = 0;
  for (let right = s - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < s; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? s - 1 - v : v;
        if (g.fixed[y]![x] || i >= bytes.length * 8) continue;
        g.dark[y]![x] = ((bytes[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
}

function applyMask(g: Grid, mask: number): void {
  const on = MASKS[mask]!;
  for (let y = 0; y < g.size; y++) for (let x = 0; x < g.size; x++) if (!g.fixed[y]![x] && on(x, y)) g.dark[y]![x] = !g.dark[y]![x];
}

const FINDER_LIKE = [true, false, true, true, true, false, true];

/** How hard a pattern is to read, by the standard's four rules; the lowest mask wins. */
function penalty(g: Grid): number {
  const s = g.size;
  let score = 0;
  let dark = 0;
  const line = (at: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i <= s; i++) {
      if (i < s && at(i) === at(i - 1)) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    for (let i = 0; i + 7 <= s; i++) {
      if (!FINDER_LIKE.every((v, k) => at(i + k) === v)) continue;
      const light = (from: number) => [0, 1, 2, 3].every((k) => from + k < 0 || from + k >= s || !at(from + k));
      if (light(i - 4) || light(i + 7)) score += 40;
    }
  };
  for (let k = 0; k < s; k++) {
    line((i) => g.dark[k]![i]!);
    line((i) => g.dark[i]![k]!);
  }
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      if (g.dark[y]![x]) dark++;
      if (x + 1 < s && y + 1 < s) {
        const c = g.dark[y]![x];
        if (c === g.dark[y]![x + 1] && c === g.dark[y + 1]![x] && c === g.dark[y + 1]![x + 1]) score += 3;
      }
    }
  return score + 10 * Math.floor(Math.abs((dark * 20) / (s * s) - 10));
}

/** The code of a text as rows of dark (true) and light modules, without the light edge; null when it is too long. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= MAX_VERSION && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > dataBytes(version) * 8) version++;
  if (version > MAX_VERSION) return null;
  const g = new Grid(sizeOf(version));
  drawPatterns(g, version);
  drawBytes(g, interleave(encodeText(bytes, version), version));
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < MASKS.length; mask++) {
    applyMask(g, mask);
    drawFormat(g, mask);
    const score = penalty(g);
    if (score < least) {
      least = score;
      best = mask;
    }
    applyMask(g, mask);
  }
  applyMask(g, best);
  drawFormat(g, best);
  return g.dark;
}

/** The dark modules as one SVG path, a run of them at a time, each module one unit; `edge` light modules around. */
export function qrPath(matrix: readonly (readonly boolean[])[], edge = 4): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let to = x;
      while (to < row.length && row[to]) to++;
      parts.push(`M${x + edge} ${y + edge}h${to - x}v1h${x - to}z`);
      x = to;
    }
  });
  return parts.join("");
}
