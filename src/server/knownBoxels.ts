/**
 * Which boxels have a system somebody knows, how many of them, and the highest number: from EDEXO-API, for the
 * Expedition planner. The map's grid has boxels everywhere, and at the galaxy's edge nearly all of them are empty space.
 *
 * Asked for by map sector (1,280 ly) and kept beside the settings for a week; for a few boxels in each of many sectors
 * (a name's letters over the galaxy) one by one, kept in memory; and for a whole-galaxy search every g and h boxel at
 * once. What is kept answers at once, also offline; a search waits only a few seconds for the rest, and the drawer asks
 * again until it is there.
 */
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomicAsync } from "./atomicWrite.js";
import { readVarint } from "./boxelFile.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import type { ExpeditionBoxel } from "./expedition.js";
import { errorText } from "./errorText.js";
import { registerGalaxyCache } from "./galaxyMemory.js";
import { edexoApiFirst } from "./lookupPolicy.js";
import { userGalaxyDir } from "./releaseFile.js";
import { MASS_CODE_LETTERS } from "../shared/boxelAdvice.js";

/** A boxel's known systems: how many, and the highest number among them. */
export interface KnownIn {
  count: number;
  top: number;
}
type Cell = readonly [number, number, number];
type Boxel = Pick<ExpeditionBoxel, "code" | "cell" | "position">;

const C = 2;
const G = 6;
const H = 7;
/** A request names at most so many sectors, or boxels (the service's own limits). */
const SECTORS_MAX = 64;
const SINGLES_MAX = 4_000;
/** A sector with fewer boxels wanted than this is asked for by those boxels. */
const WHOLE_SECTOR_FROM = 30;
/** Of boxels asked for one by one, only the nearest so many. */
export const NEAREST_ASKED = 24_000;
/** ... and so many answers about them are kept, for half a day. */
const SINGLES_KEPT = 50_000;
const SINGLES_MS = 12 * 3_600_000;
/** A sector is asked about again after a week; until the new answer is there, the old one counts. */
const AGAIN_MS = 7 * 86_400_000;
/** After an ask that failed, and for a service that does not have the question yet. */
const FAILED_MS = 60_000;
const NOT_THERE_MS = 3_600_000;
const ASK_TIMEOUT_MS = 25_000;
/** Boxels held in memory (12 bytes each), and sectors kept on the disk (at most 120 kB each). */
const HELD_MAX = 3_000_000;
const FILES_MAX = 600;

/** The list of every g and h boxel goes among the sectors' under this number. */
const BIG = -1;

interface List {
  /** When it was asked for (ms). */
  at: number;
  /** The smallest mass code in it. */
  least: number;
  keys: Uint32Array;
  tops: Uint32Array;
  counts: Uint32Array;
}

/** What a search has to know: worked out from its boxels once, asked about until it is all there. */
export interface KnownNeed {
  big: boolean;
  /** The smallest mass code wanted of the sectors. */
  least: number;
  sectors: Map<number, Cell>;
  /** Single boxels by the address of their system 0, the nearest first. */
  singles: number[];
  /** Boxels past {@link NEAREST_ASKED}: nothing is asked about them. */
  left: number;
}

/** More answers are on their way, or cannot be had; "" when nothing is missing. */
export type KnownState = "" | "asking" | "off";

/** A sector's number; null for a cell outside the game's own grid, where there is nothing. */
const sectorNo = ([x, y, z]: Cell): number | null => (x >= 0 && x < 128 && y >= 0 && y < 64 && z >= 0 && z < 128 ? (x * 64 + y) * 128 + z : null);
const cellOf = (no: number): Cell => [Math.floor(no / 8192), Math.floor(no / 128) % 64, no % 128];

/** The address of a boxel's system 0 (shared/id64.ts has the layout). */
export function boxelAddress(b: Boxel): number {
  const mc = MASS_CODE_LETTERS.indexOf(b.code);
  const per = 2 ** (7 - mc);
  const gx = b.cell[0] * per + (b.position % 128);
  const gy = b.cell[1] * per + (Math.floor(b.position / 128) % 128);
  const gz = b.cell[2] * per + Math.floor(b.position / 16384);
  return ((gx * 64 * per + gy) * 128 * per + gz) * 8 + mc;
}

/** Every boxel a search over the whole galaxy lists. */
export const WHOLE_GALAXY: KnownNeed = { big: true, least: G, sectors: new Map(), singles: [], left: 0 };

export function knownNeed(boxels: readonly (Boxel & { distanceLy: number })[]): KnownNeed {
  const bySector = new Map<number, (Boxel & { distanceLy: number })[]>();
  const single: (Boxel & { distanceLy: number })[] = [];
  const need: KnownNeed = { big: false, least: H, sectors: new Map(), singles: [], left: 0 };
  const big = (b: Boxel): boolean => b.code >= "g";
  const bigIn = new Set<number>();
  for (const b of boxels) {
    const no = sectorNo(b.cell);
    if (no === null) continue;
    if (big(b)) bigIn.add(no);
    if (b.code < "c") single.push(b);
    else if (!bySector.get(no)?.push(b)) bySector.set(no, [b]);
  }
  need.big = bigIn.size > SECTORS_MAX;
  for (const [no, all] of bySector) {
    const list = need.big ? all.filter((b) => !big(b)) : all;
    if (list.length < WHOLE_SECTOR_FROM) single.push(...list);
    else {
      need.sectors.set(no, list[0]!.cell);
      for (const b of list) need.least = Math.min(need.least, MASS_CODE_LETTERS.indexOf(b.code));
    }
  }
  single.sort((a, b) => a.distanceLy - b.distanceLy);
  need.singles = single.slice(0, NEAREST_ASKED).map(boxelAddress);
  need.left = single.length - need.singles.length;
  return need;
}

/** A {@link Raw} one unpacked: each key as its distance from the one before, the highest number, and how many of the numbers up to it are not known. */
function listFrom(v: unknown, at: number, least: number): List | null {
  const o = v as { n?: unknown; boxels?: unknown } | null;
  if (!o || typeof o !== "object" || typeof o.n !== "number" || !Number.isInteger(o.n) || typeof o.boxels !== "string") return null;
  const buf = Buffer.from(o.boxels, "base64");
  if (o.n < 0 || o.n * 3 > buf.length) return null;
  const [keys, tops, counts] = [new Uint32Array(o.n), new Uint32Array(o.n), new Uint32Array(o.n)];
  const c = { at: 0 };
  let key = 0;
  try {
    for (let i = 0; i < o.n; i++) {
      keys[i] = key += readVarint(buf, c);
      tops[i] = readVarint(buf, c);
      counts[i] = tops[i]! + 1 - readVarint(buf, c);
    }
  } catch {
    return null;
  }
  return c.at === buf.length ? { at, least, keys, tops, counts } : null;
}

function find(l: List, key: number): KnownIn | null {
  let lo = 0;
  let hi = l.keys.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const k = l.keys[mid]!;
    if (k === key) return { count: l.counts[mid]!, top: l.tops[mid]! };
    if (k < key) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

type Body = { big: true } | { sectors: Cell[]; least: string } | { boxels: number[] };
/** A list as the service sends it, and as it is kept. */
interface Raw {
  n: number;
  boxels: string;
}

export class KnownBoxels {
  /** By sector number, or {@link BIG}; the last one needed last. */
  private lists = new Map<number, List>();
  private singles = { since: 0, of: new Map<number, KnownIn | null>() };
  /** The kept files' names, read once. */
  private files: Set<string> | null = null;
  private wanted: KnownNeed | null = null;
  private run: Promise<void> | null = null;
  private batch: Promise<boolean> = Promise.resolve(true);
  private writing: Promise<void> = Promise.resolve();
  private notBefore = 0;
  /** Moves with every answer that came: what was worked out from fewer is worked out again. */
  revision = 0;

  constructor(
    private readonly dir: () => string = () => path.join(userGalaxyDir(), "known-boxels"),
    private readonly now: () => number = Date.now,
  ) {}

  /** Lets go of the lists (galaxyMemory.ts); the files stay, and so do the single boxels' answers, which have none. */
  clear(): void {
    this.lists.clear();
    this.files = null;
  }

  /** What is known in a boxel: null when nobody knows a system there, undefined when that was not asked yet. */
  of(b: Boxel): KnownIn | null | undefined {
    const no = sectorNo(b.cell);
    if (no === null) return null;
    const mc = MASS_CODE_LETTERS.indexOf(b.code);
    const l = this.lists.get(no);
    if (l && mc >= l.least) return find(l, mc * 2 ** 21 + b.position);
    const big = mc >= G ? this.lists.get(BIG) : undefined;
    if (big) {
      const [x, y, z] = b.cell;
      const p = b.position;
      return find(big, (x * 65_536 + y * 256 + z) * 16 + (mc === H ? 8 : (p & 1) + 2 * ((p >> 7) & 1) + 4 * (p >> 14)));
    }
    return this.singles.of.get(boxelAddress(b));
  }

  /**
   * Reads what is kept of a need, and asks for the rest, for `waitMs` at the longest (it still comes after that); 0: asks
   * for nothing.
   */
  async ask(need: KnownNeed, waitMs: number, api: EdexoApiClient = sharedEdexoApi()): Promise<KnownState> {
    await this.read(need);
    if (waitMs > 0 && this.singles.of.size && this.now() - this.singles.since > SINGLES_MS) this.singles = { since: this.now(), of: new Map() };
    if (waitMs > 0 && this.now() >= this.notBefore && edexoApiFirst("boxels") && api.usable && this.next(need)) {
      this.wanted = need;
      this.run ??= this.work(api).finally(() => (this.run = null));
      const until = Date.now() + waitMs;
      for (let left = waitMs; left > 0 && this.run !== null && this.next(need, true); left = until - Date.now()) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([this.batch, new Promise<void>((go) => (timer = setTimeout(go, left)))]);
        clearTimeout(timer);
        // The next batch takes the place of one that is done.
        await new Promise((go) => setImmediate(go));
      }
    }
    return !this.next(need, true) ? "" : this.run ? "asking" : "off";
  }

  private fresh(l: List | undefined, least: number, anyAge: boolean): boolean {
    return !!l && l.least <= least && (anyAge || this.now() - l.at < AGAIN_MS);
  }

  /** The next request of a need: first what is not known at all, then (unless `missing`) what is a week old. */
  private next(need: KnownNeed, missing = false): Body | null {
    const lists = (anyAge: boolean): Body | null => {
      if (need.big && !this.fresh(this.lists.get(BIG), G, anyAge)) return { big: true };
      const sectors: Cell[] = [];
      for (const [no, cell] of need.sectors) {
        if (this.fresh(this.lists.get(no), need.least, anyAge)) continue;
        sectors.push(cell);
        if (sectors.length === SECTORS_MAX) break;
      }
      return sectors.length ? { sectors, least: MASS_CODE_LETTERS[need.least]! } : null;
    };
    const first = lists(true);
    if (first) return first;
    const boxels: number[] = [];
    for (const a of need.singles) {
      if (this.singles.of.has(a)) continue;
      boxels.push(a);
      if (boxels.length === SINGLES_MAX) break;
    }
    return boxels.length ? { boxels } : missing ? null : lists(false);
  }

  /** One request after the other, for the search asked last: an older one still open asks again by itself. */
  private async work(api: EdexoApiClient): Promise<void> {
    let wrote = false;
    while (this.wanted) {
      const body = this.next(this.wanted);
      if (!body) break;
      this.batch = this.post(body, api).catch((e: unknown) => {
        console.warn("[edexo-compare] known boxels:", errorText(e));
        this.notBefore = this.now() + FAILED_MS;
        return false;
      });
      if (!(await this.batch)) break;
      wrote = true;
    }
    this.wanted = null;
    if (wrote) this.writing = this.writing.then(() => this.prune()).catch(() => undefined);
  }

  /** False when nothing came. */
  private async post(body: Body, api: EdexoApiClient): Promise<boolean> {
    const now = this.now();
    const r = await api.postJsonAnswer<{ big?: unknown; known?: unknown; sectors?: Record<string, unknown> }>("/v1/boxels", body, ASK_TIMEOUT_MS);
    const lists: [no: number, raw: unknown, least: number][] = [];
    if ("big" in body) lists.push([BIG, r.value?.big, G]);
    // The service leaves out what did not fit its answer: those are asked for again.
    else if ("sectors" in body) for (const c of body.sectors) lists.push([sectorNo(c)!, r.value?.sectors?.[c.join()], "abcdefgh".indexOf(body.least)]);
    let came = false;
    for (const [no, raw, least] of lists) {
      const l = listFrom(raw, now, least);
      if (!l) continue;
      came = true;
      this.hold(no, l);
      this.write(no, l, raw as Raw);
    }
    const known = r.value?.known;
    if ("boxels" in body && Array.isArray(known) && known.length === body.boxels.length) {
      if (this.singles.of.size + known.length > SINGLES_KEPT) this.singles = { since: now, of: new Map() };
      (known as unknown[]).forEach((k, i) => {
        const some = Array.isArray(k) && Number.isInteger(k[0]) && Number.isInteger(k[1]);
        this.singles.of.set(body.boxels[i]!, some ? { count: k[0] as number, top: k[1] as number } : null);
      });
      came = true;
    }
    if (came) this.revision++;
    else this.notBefore = now + (r.value === null ? NOT_THERE_MS : FAILED_MS);
    return came;
  }

  /** In the background: an answer that cannot be kept still counts until the app closes. */
  private write(no: number, { at, least }: List, { n, boxels }: Raw): void {
    const file = fileName(no);
    this.writing = this.writing
      .then(async () => {
        await mkdir(this.dir(), { recursive: true });
        await writeFileAtomicAsync(path.join(this.dir(), file), JSON.stringify({ version: 1, at, least, n, boxels }));
        this.files?.add(file);
      })
      .catch((e: unknown) => console.warn("[edexo-compare] known boxels:", errorText(e)));
  }

  /** Once all that was asked for is there and written. */
  async settled(): Promise<void> {
    await this.run;
    await this.writing;
  }

  private hold(no: number, l: List): void {
    this.lists.delete(no);
    this.lists.set(no, l);
  }

  /** Takes what the files have of a need into memory. */
  private async read(need: KnownNeed): Promise<void> {
    if (!this.files) {
      const names = await readdir(this.dir()).catch(() => [] as string[]);
      this.files ??= new Set(names);
    }
    const before = this.lists.size;
    for (const no of [...(need.big ? [BIG] : []), ...need.sectors.keys()]) {
      const had = this.lists.get(no);
      if (had) {
        this.hold(no, had);
        continue;
      }
      if (!this.files?.has(fileName(no))) continue;
      const l = await readFile(path.join(this.dir(), fileName(no)), "utf8").then(listFromFile, () => null);
      // Unreadable: asked for again. An answer that came meanwhile is the newer one.
      if (!l) this.files?.delete(fileName(no));
      else if (!this.lists.has(no)) this.hold(no, l);
    }
    if (this.lists.size !== before) this.revision++;
    let held = 0;
    for (const l of this.lists.values()) held += l.keys.length;
    for (const [no, l] of this.lists) {
      if (held <= HELD_MAX) break;
      if (need.sectors.has(no) || no === BIG) continue;
      this.lists.delete(no);
      held -= l.keys.length;
    }
  }

  /** The files longest not written go, past {@link FILES_MAX}. */
  private async prune(): Promise<void> {
    const names = (await readdir(this.dir()).catch(() => [] as string[])).filter((f) => /^\d+-\d+-\d+\.json$/.test(f));
    if (names.length <= FILES_MAX) return;
    const ages = await Promise.all(names.map(async (f) => ({ f, at: await stat(path.join(this.dir(), f)).then((s) => s.mtimeMs, () => 0) })));
    ages.sort((a, b) => a.at - b.at);
    for (const { f } of ages.slice(0, names.length - FILES_MAX)) {
      await rm(path.join(this.dir(), f), { force: true }).catch(() => undefined);
      this.files?.delete(f);
    }
  }
}

const fileName = (no: number): string => (no === BIG ? "big.json" : `${cellOf(no).join("-")}.json`);

function listFromFile(text: string): List | null {
  try {
    const j = JSON.parse(text) as { version?: number; at?: unknown; least?: unknown };
    if (j.version !== 1 || typeof j.at !== "number" || typeof j.least !== "number" || j.least < C || j.least > H) return null;
    return listFrom(j, j.at, j.least);
  } catch {
    return null;
  }
}

export const knownBoxels = new KnownBoxels();
registerGalaxyCache("known-boxels", () => knownBoxels.clear());
