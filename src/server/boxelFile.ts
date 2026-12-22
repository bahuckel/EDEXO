/** What the packed boxel files share: eight letters of magic, a version, a JSON header, and numbers written as varints. */

/** The header of a packed file: its meta, and where the data after it begins. */
export function readBoxelHeader<Meta = Record<string, unknown>>(
  buf: Buffer,
  magic: string,
  /** The file's name in the errors ("boxel-metal"). */
  what: string,
  versions: readonly number[] = [1],
): { version: number; meta: Meta; at: number } {
  if (buf.length < 16 || buf.toString("latin1", 0, 8) !== magic) throw new Error(`not a ${what} file`);
  const version = buf.readUInt32LE(8);
  if (!versions.includes(version)) throw new Error(`${what} version ${version} is not supported`);
  const at = 16 + buf.readUInt32LE(12);
  if (at > buf.length) throw new Error(`${what} file is truncated`);
  return { version, meta: JSON.parse(buf.toString("utf8", 16, at)) as Meta, at };
}

/** A place in a buffer that moves on as it is read. */
export type Cursor = { at: number };

/** The next number: seven bits a byte, lowest first, the top bit set on all but the last. Up to 2^53. */
export function readVarint(buf: Buffer, c: Cursor): number {
  let v = 0;
  let scale = 1;
  for (;;) {
    if (c.at >= buf.length) throw new Error("the file is truncated");
    const b = buf[c.at++]!;
    v += (b & 0x7f) * scale;
    if (b < 0x80) return v;
    scale *= 128;
  }
}
