/**
 * The links that open EDEXO on another device, one for each network this PC is on (server/lanNetworks.ts), and what
 * such a network is for. Named, not shown as numbers: a name says which one the phone is on, and an address on the
 * screen is one more thing on a stream.
 */
export type LanReach =
  /** The home network, by cable or Wi-Fi. */
  | "lan"
  /** A private network over the internet: ZeroTier, Tailscale, a VPN. */
  | "vpn"
  /** Between this PC and its own virtual machines. */
  | "virtual";

export interface LanLink {
  /** Carries the access key when one is needed (server/lanAuth.ts). */
  url: string;
  /** "LAN", "LAN Wi-Fi", "ZeroTier", "WSL": told apart from every other one in the list. */
  name: string;
  reach: LanReach;
}

/** Who can open such a link. */
export function lanReachNote({ name, reach }: Pick<LanLink, "name" | "reach">): string {
  if (reach === "lan") return "for devices on your home network, by cable or Wi-Fi";
  if (reach === "vpn") return `for devices signed in to the same ${name === "VPN" ? "VPN" : `${name} network`}, away from home too`;
  return "between this PC and its own virtual machines: a phone cannot open it";
}
