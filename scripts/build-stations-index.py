"""The station index for the galaxy map's Stations layer, Carriers & Stations and Colonize (plan 7.1 of 1.2.16; daily
since plan-1.4.8 item 16), from Spansh's nightly galaxy_stations.json.gz (owner, 2026-10-13: EDSM's dump was cut short
on their server and has no pad sizes; EDAstro's stations.csv is EDSM's, last built 2025-04-30). Fleet carriers are left
out (the Carriers screen has them, and they move). Writes stations.bin, stations.bin.gz and stations.meta.json into the
output folder; the .gz and the meta are what the galaxy-index release carries (src/server/stationsIndex.ts reads them).

File (little-endian):
  "EDEXOSTA", u32 version 1, u32 meta length, meta JSON (builtAt, dump date, source, services[], types[], counts)
  u32 systems, u32 stations
  systems  (22 B each, by id64): x y z float32, name offset u32, first station u32, station count u16
  stations (20 B each, grouped by system): system index u32, services u32 (bit i = meta.services[i]),
           type u8 (meta.types), largest pad u8 (0 none, 1 S, 2 M, 3 L), distance to arrival float32 (ls),
           updated u16 (days since 2014-01-01), name offset u32
  strings: u8 length + UTF-8, names cut to 255 bytes

usage: python scripts/build-stations-index.py <galaxy_stations.json.gz | -> <output folder> [source Last-Modified]
  "-" reads the gzip from stdin, so the daily job streams Spansh's 4.8 GB dump without keeping it:
  curl -sSL https://downloads.spansh.co.uk/galaxy_stations.json.gz | python scripts/build-stations-index.py - out
The optional Last-Modified of Spansh's file goes into stations.meta.json as sourceModified, so the daily job can skip
a day Spansh did not rebuild (.github/workflows/stations-index.yml).
"""
import datetime
import gzip
import io
import json
import os
import shutil
import struct
import sys
import time

if len(sys.argv) not in (3, 4):
    sys.exit(__doc__)
SRC, OUT_DIR = sys.argv[1], sys.argv[2]
SOURCE_MODIFIED = sys.argv[3] if len(sys.argv) == 4 else None
os.makedirs(OUT_DIR, exist_ok=True)
OUT = os.path.join(OUT_DIR, "stations.bin")
# The order is the file's: bit i = SERVICES[i], type code = TYPES index. Only ever append (old files keep their meaning).
SERVICES = [
    "Refuel", "Repair", "Restock", "Market", "Outfitting", "Shipyard", "Universal Cartographics", "Vista Genomics",
    "Interstellar Factors Contact", "Material Trader", "Technology Broker", "Black Market", "Search and Rescue",
    "Crew Lounge", "Tuning", "Frontline Solutions", "Apex Interstellar", "Pioneer Supplies", "Bartender",
    "Refinery Contact", "Construction Services", "System Colonisation", "Powerplay", "Missions", "Shop",
    "Social Space", "Livery", "Workshop",
    # Not "Redemption Office" (plan-1.4.5 §4d, 2026-12-04): Spansh lists it on Drake-class carriers only, which this
    # file leaves out; 0 of 800,709 stations had it in the 2026-10-12 dump.
]
TYPES = [
    "", "Coriolis Starport", "Orbis Starport", "Ocellus Starport", "Dodec Starport", "Asteroid base", "Mega ship",
    "Outpost", "Planetary Port", "Planetary Outpost", "Settlement", "Planetary Construction Depot",
    "Space Construction Depot", "Surface Settlement", "Dockable Planet Station",
]
SKIP_TYPES = {"Drake-Class Carrier"}
BIT = {s: i for i, s in enumerate(SERVICES)}
TYPE = {t: i for i, t in enumerate(TYPES)}
# The pad a type always has (src/server/stationsIndex.ts PAD_FLOOR): the game reports Orbital Construction Sites as
# medium only though large ships dock (owner, 2026-10-13), and some ports come with no pads.
PAD_FLOOR = {
    "Space Construction Depot": 3, "Planetary Construction Depot": 3, "Coriolis Starport": 3, "Orbis Starport": 3,
    "Ocellus Starport": 3, "Dodec Starport": 3, "Asteroid base": 3, "Planetary Port": 3, "Mega ship": 3,
    "Outpost": 2, "Planetary Outpost": 2,
}
EPOCH = datetime.date(2014, 1, 1)
# The dump's date = its newest station update, never one in the future (the 2026-12-17 dump holds one dated 2198-09-24).
LATEST_OK = (datetime.datetime.now(datetime.timezone.utc).date() + datetime.timedelta(days=1)).isoformat()

t0 = time.time()
systems = []  # (id64, x, y, z, name, [stations])
unknown_types = {}
dump_date = None
raw = sys.stdin.buffer if SRC == "-" else open(SRC, "rb")
f = io.TextIOWrapper(gzip.GzipFile(fileobj=raw), encoding="utf-8")
for line in f:
    line = line.strip().rstrip(",")
    if not line.startswith("{"):
        continue
    o = json.loads(line)
    c = o.get("coords") or {}
    if c.get("x") is None:
        continue
    rows = []
    for lst in [o.get("stations") or []] + [b.get("stations") or [] for b in o.get("bodies") or []]:
        for s in lst:
            t = s.get("type") or ""
            if t in SKIP_TYPES:
                continue
            if t not in TYPE:
                unknown_types[t] = unknown_types.get(t, 0) + 1
                t = ""
            mask = 0
            # A station still being built lists the services it will have.
            building = "construction" in (s.get("state") or "").lower()
            for sv in [] if building else s.get("services") or []:
                if sv in BIT:
                    mask |= 1 << BIT[sv]
            lp = s.get("landingPads") or {}
            pad = 3 if lp.get("large") else 2 if lp.get("medium") else 1 if lp.get("small") else 0
            pad = max(pad, PAD_FLOOR.get(t, 0))
            u = (s.get("updateTime") or "")[:10]
            try:
                day = (datetime.date.fromisoformat(u) - EPOCH).days
                if u <= LATEST_OK and (dump_date is None or u > dump_date):
                    dump_date = u
            except ValueError:
                day = 0
            rows.append((s.get("name") or "", mask, TYPE[t], pad, float(s.get("distanceToArrival") or 0),
                         max(0, min(day, 65535))))
    if rows:
        systems.append((int(o["id64"]), c["x"], c["y"], c["z"], o.get("name") or "", rows))
print(f"read {len(systems):,} systems in {time.time() - t0:.0f}s; unknown types {unknown_types}", flush=True)
if not systems:
    sys.exit("no stations read: not Spansh's stations dump?")

systems.sort(key=lambda s: s[0])
strings = bytearray()
offsets = {}


def string_at(text):
    b = text.encode("utf-8")[:255]
    at = offsets.get(b)
    if at is None:
        at = len(strings)
        offsets[b] = at
        strings.append(len(b))
        strings.extend(b)
    return at


sys_tab = bytearray()
st_tab = bytearray()
n_st = 0
for si, (_id, x, y, z, name, rows) in enumerate(systems):
    sys_tab += struct.pack("<fffIIH", x, y, z, string_at(name), n_st, len(rows))
    for (sname, mask, t, pad, dist, day) in rows:
        st_tab += struct.pack("<IIBBfHI", si, mask, t, pad, dist, day, string_at(sname))
        n_st += 1
built = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
meta = json.dumps({
    "builtAt": built, "dump": dump_date, "source": "Spansh galaxy_stations.json.gz, scripts/build-stations-index.py",
    "services": SERVICES, "types": TYPES, "systems": len(systems), "stations": n_st,
}).encode()
with open(OUT, "wb") as out:
    out.write(b"EDEXOSTA" + struct.pack("<II", 1, len(meta)) + meta)
    out.write(struct.pack("<II", len(systems), n_st))
    out.write(sys_tab)
    out.write(st_tab)
    out.write(strings)
with open(OUT, "rb") as a, gzip.GzipFile(OUT + ".gz", "wb", compresslevel=9, mtime=0) as b:
    shutil.copyfileobj(a, b)
with open(os.path.join(OUT_DIR, "stations.meta.json"), "w", encoding="utf-8", newline="") as m:
    json.dump({"stations": n_st, "systems": len(systems), "dump": dump_date, "builtAt": built,
               "bytes": os.path.getsize(OUT + ".gz"),
               **({"sourceModified": SOURCE_MODIFIED} if SOURCE_MODIFIED else {})}, m)
print(f"{n_st:,} stations in {len(systems):,} systems -> {OUT} {os.path.getsize(OUT) / 1e6:.1f} MB, "
      f".gz {os.path.getsize(OUT + '.gz') / 1e6:.1f} MB, newest record {dump_date}, {time.time() - t0:.0f}s")
