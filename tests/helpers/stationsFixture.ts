/** The station index file (build_stations.py layout) for a handful of systems: tests/stationsIndex + stationsAlong. */
export const SERVICES = [
  "Refuel",
  "Repair",
  "Restock",
  "Market",
  "Universal Cartographics",
  "Vista Genomics",
  "Material Trader",
];
export const TYPES = ["", "Coriolis Starport", "Outpost", "Settlement", "Planetary Construction Depot"];

export interface St {
  name: string;
  services: string[];
  type: string;
  pad: 0 | 1 | 2 | 3;
  ls: number;
  day?: number;
}
export interface Sys {
  name: string;
  x: number;
  y: number;
  z: number;
  stations: St[];
}

/** The builder's layout (build_stations.py), for a handful of systems. */
export function encode(systems: Sys[]): Buffer {
  const strings: number[] = [];
  const at = new Map<string, number>();
  const str = (t: string) => {
    if (at.has(t)) return at.get(t)!;
    const b = Buffer.from(t, "utf8");
    at.set(t, strings.length);
    strings.push(b.length, ...b);
    return at.get(t)!;
  };
  const sysTab: Buffer[] = [];
  const stTab: Buffer[] = [];
  let n = 0;
  systems.forEach((s, si) => {
    const r = Buffer.alloc(22);
    r.writeFloatLE(s.x, 0);
    r.writeFloatLE(s.y, 4);
    r.writeFloatLE(s.z, 8);
    r.writeUInt32LE(str(s.name), 12);
    r.writeUInt32LE(n, 16);
    r.writeUInt16LE(s.stations.length, 20);
    sysTab.push(r);
    for (const st of s.stations) {
      const o = Buffer.alloc(20);
      o.writeUInt32LE(si, 0);
      o.writeUInt32LE(st.services.reduce((m, x) => m | (1 << SERVICES.indexOf(x)), 0) >>> 0, 4);
      o[8] = TYPES.indexOf(st.type);
      o[9] = st.pad;
      o.writeFloatLE(st.ls, 10);
      o.writeUInt16LE(st.day ?? 4667, 14);
      o.writeUInt32LE(str(st.name), 16);
      stTab.push(o);
      n++;
    }
  });
  const meta = Buffer.from(
    JSON.stringify({
      services: SERVICES,
      types: TYPES,
      systems: systems.length,
      stations: n,
      dump: "2026-10-12",
    }),
  );
  const head = Buffer.alloc(16);
  head.write("EDEXOSTA", 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(meta.length, 12);
  const counts = Buffer.alloc(8);
  counts.writeUInt32LE(systems.length, 0);
  counts.writeUInt32LE(n, 4);
  return Buffer.concat([head, meta, counts, ...sysTab, ...stTab, Buffer.from(strings)]);
}
