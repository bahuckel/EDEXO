/**
 * The names of this PC's networks (server/lanNetworks.ts): the LAN comes first whatever its number is, and every link
 * has a name of its own.
 */
import type { NetworkInterfaceInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { lanNetworks } from "../src/server/lanNetworks.js";

const at = (address: string, mac = "d8:43:ae:00:00:01"): NetworkInterfaceInfo[] => [
  { address: "fe80::1", family: "IPv6", mac, internal: false, netmask: "", cidr: null, scopeid: 1 },
  { address, family: "IPv4", mac, internal: address.startsWith("127."), netmask: "255.255.255.0", cidr: null },
];
const names = (nets: Record<string, NetworkInterfaceInfo[]>) => lanNetworks(7111, nets).map((n) => [n.name, n.url.slice(7, -5)]);

describe("this PC's networks", () => {
  it("lists the LAN before a private network and a virtual machine's", () => {
    const nets = {
      "vEthernet (WSL)": at("172.24.0.1", "00:15:5d:00:00:01"),
      "ZeroTier One [0123456789abcdef]": at("172.26.0.2"),
      Ethernet: at("192.168.1.20"),
      "Loopback Pseudo-Interface 1": at("127.0.0.1"),
    };
    expect(lanNetworks(7111, nets)).toEqual([
      { url: "http://192.168.1.20:7111", name: "LAN", reach: "lan" },
      { url: "http://172.26.0.2:7111", name: "ZeroTier", reach: "vpn" },
      { url: "http://172.24.0.1:7111", name: "WSL", reach: "virtual" },
    ]);
  });

  it("says which is the cable and which is Wi-Fi when there are both", () => {
    expect(names({ "Wi-Fi": at("192.168.1.30"), "Ethernet 2": at("192.168.1.31") })).toEqual([["LAN cable", "192.168.1.31"], ["LAN Wi-Fi", "192.168.1.30"]]);
    expect(names({ WLAN: at("192.168.1.30") })).toEqual([["LAN", "192.168.1.30"]]);
  });

  it("knows them on Linux too", () => {
    expect(
      names({ docker0: at("172.17.0.1", "02:42:00:00:00:01"), wlp2s0: at("10.0.0.7"), enp3s0: at("10.0.0.6"), tailscale0: at("100.64.0.2"), virbr0: at("192.168.122.1"), tun0: at("10.8.0.2") }),
    ).toEqual([["LAN cable", "10.0.0.6"], ["LAN Wi-Fi", "10.0.0.7"], ["VPN", "10.8.0.2"], ["Tailscale", "100.64.0.2"], ["Docker", "172.17.0.1"], ["Virtual machines", "192.168.122.1"]]);
  });

  it("takes a Hyper-V switch on the network card for the LAN it is on", () => {
    expect(names({ "vEthernet (External)": at("192.168.1.20") })).toEqual([["LAN", "192.168.1.20"]]);
    expect(names({ "vEthernet (Lab)": at("172.30.0.1", "00:15:5d:00:00:02") })).toEqual([["Virtual machines", "172.30.0.1"]]);
  });

  it("gives two of a kind different names", () => {
    const two = { Ethernet: [...at("192.168.1.20"), ...at("192.168.1.21")], "Ethernet 2": at("10.0.0.5") };
    expect(names(two)).toEqual([["LAN cable (Ethernet 2)", "10.0.0.5"], ["LAN cable (Ethernet) 1", "192.168.1.20"], ["LAN cable (Ethernet) 2", "192.168.1.21"]]);
  });
});
