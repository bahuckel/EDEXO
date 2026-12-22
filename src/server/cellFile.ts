/**
 * What neutrons.bin and laboratory.bin share: the header, the sector cells with where their records are, the records
 * (read by the callers), and the table of the names that are not the ones their address gives.
 */
import { fstatSync, readSync } from "node:fs";

const CELL_B = 14;

/** One sector's records: `count` of them from record `first`. */
export interface FileCell {
  sx: number;
  sy: number;
  sz: number;
  first: number;
  count: number;
}

export interface CellFile<Meta> {
  meta: Meta;
  cells: FileCell[];
  /** Records in the file, and the byte the first one is at. */
  count: number;
  recAt: number;
  /** Record number to its place in the strings. */
  named: Map<number, number>;
  /** The string at a place in the strings: a length byte, then UTF-8. */
  str: (off: number) => string;
}

export function readCellFile<Meta>(fd: number, magic: string, what: string, recordBytes: number): CellFile<Meta> {
  const at = (from: number, len: number) => {
    const b = Buffer.alloc(len);
    readSync(fd, b, 0, len, from);
    return b;
  };
  const head = at(0, 16);
  if (head.toString("latin1", 0, 8) !== magic) throw new Error(`not a ${what}`);
  const version = head.readUInt32LE(8);
  if (version !== 1) throw new Error(`${what} version ${version} is not supported`);
  const metaLen = head.readUInt32LE(12);
  const size = fstatSync(fd).size;
  const metaBuf = at(16, metaLen + 4);
  const meta = JSON.parse(metaBuf.toString("utf8", 0, metaLen)) as Meta;
  const nCells = metaBuf.readUInt32LE(metaLen);
  const cellAt = 16 + metaLen + 4;
  const cellBuf = at(cellAt, nCells * CELL_B);
  const cells: FileCell[] = [];
  let count = 0;
  for (let o = 0; o < cellBuf.length; o += CELL_B) {
    const cell = {
      sx: cellBuf.readUInt16LE(o),
      sy: cellBuf.readUInt16LE(o + 2),
      sz: cellBuf.readUInt16LE(o + 4),
      first: cellBuf.readUInt32LE(o + 6),
      count: cellBuf.readUInt32LE(o + 10),
    };
    cells.push(cell);
    count += cell.count;
  }
  const recAt = cellAt + cellBuf.length;
  const namedAt = recAt + count * recordBytes;
  if (namedAt + 4 > size) throw new Error(`${what} is truncated`);
  const pairs = at(namedAt + 4, at(namedAt, 4).readUInt32LE(0) * 8);
  const strAt = namedAt + 4 + pairs.length;
  const strs = at(strAt, Math.max(0, size - strAt));
  const named = new Map<number, number>();
  for (let o = 0; o < pairs.length; o += 8) named.set(pairs.readUInt32LE(o), pairs.readUInt32LE(o + 4));
  return { meta, cells, count, recAt, named, str: (off) => strs.toString("utf8", off + 1, off + 1 + (strs[off] ?? 0)) };
}
