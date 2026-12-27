/**
 * The networks this PC is on, by the names their adapters go by: the LAN first, since that is the one a phone at home
 * is on, then private networks over the internet, then those between this PC and its virtual machines.
 */
import os from "node:os";
import type { LanLink, LanReach } from "../shared/lanLinks.js";

type Interfaces = ReturnType<typeof os.networkInterfaces>;

/** Private networks over the internet, by a word in the adapter's name. */
const VPNS: readonly [RegExp, string][] = [
  [/zerotier|^zt[a-z0-9]{8}/i, "ZeroTier"],
  [/tailscale/i, "Tailscale"],
  [/hamachi/i, "Hamachi"],
  [/radmin/i, "Radmin VPN"],
  [/wireguard|^wg\d/i, "WireGuard"],
  [/nordlynx|nordvpn/i, "NordVPN"],
  [/proton/i, "Proton VPN"],
  [/openvpn|vpn|^(tun|tap|utun|ppp)\d/i, "VPN"],
];
/** Networks a virtual machine's program makes on this PC. */
const VIRTUAL: readonly [RegExp, string][] = [
  [/\bwsl\b/i, "WSL"],
  [/virtualbox|^vboxnet/i, "VirtualBox"],
  [/vmware|^vmnet/i, "VMware"],
  [/docker|^br-[0-9a-f]{6}/i, "Docker"],
  [/default switch|^virbr/i, "Virtual machines"],
];
/** What those programs' own adapters have for a hardware address: Hyper-V, VirtualBox, Docker. */
const VIRTUAL_MAC = /^(00:15:5d|0a:00:27|02:42)/i;
const WIFI = /wi-?fi|wlan|wireless|^wl[pxos]/i;

function named(adapter: string, mac: string): { name: string; reach: LanReach; wifi: boolean } {
  const of = (list: readonly [RegExp, string][]) => list.find(([word]) => word.test(adapter))?.[1];
  const virtual = of(VIRTUAL) ?? (VIRTUAL_MAC.test(mac) ? "Virtual machines" : undefined);
  if (virtual) return { name: virtual, reach: "virtual", wifi: false };
  const vpn = of(VPNS);
  if (vpn) return { name: vpn, reach: "vpn", wifi: false };
  return { name: "LAN", reach: "lan", wifi: WIFI.test(adapter) };
}

const ORDER: readonly LanReach[] = ["lan", "vpn", "virtual"];

/** `http://<address>:<port>` for each of them, without the access key. */
export function lanNetworks(port: number, interfaces: Interfaces = os.networkInterfaces()): LanLink[] {
  const found = new Map<string, ReturnType<typeof named> & { url: string; adapter: string }>();
  for (const [adapter, infos] of Object.entries(interfaces))
    for (const info of infos ?? []) {
      const family = info.family as string | number;
      if ((family !== "IPv4" && family !== 4) || info.internal) continue;
      const url = `http://${info.address}:${port}`;
      if (!found.has(url)) found.set(url, { ...named(adapter, info.mac), url, adapter });
    }
  const all = [...found.values()].sort(
    (a, b) => ORDER.indexOf(a.reach) - ORDER.indexOf(b.reach) || Number(a.wifi) - Number(b.wifi) || a.url.localeCompare(b.url, "en", { numeric: true }),
  );
  // A cable and Wi-Fi at once: said which is which.
  const lans = all.filter((n) => n.reach === "lan");
  if (lans.length > 1) for (const n of lans) n.name = n.wifi ? "LAN Wi-Fi" : "LAN cable";
  // Two of a kind go by their adapters, two addresses of one adapter by a number.
  const twice = (list: typeof all) => list.filter((n) => list.some((o) => o !== n && o.name === n.name));
  for (const n of twice(all)) n.name = `${n.name} (${n.adapter})`;
  const seen = new Map<string, number>();
  for (const n of twice(all)) {
    const nth = (seen.get(n.name) ?? 0) + 1;
    seen.set(n.name, nth);
    n.name = `${n.name} ${nth}`;
  }
  return all.map(({ url, name, reach }) => ({ url, name, reach }));
}
