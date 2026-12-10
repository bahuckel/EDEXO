/**
 * The radar's frame and a HUD socket that connects later (HUD review 2026-12-10). The HUD's state frames no longer carry
 * the radar (wsChannels.ts), so a new HUD gets the last radar frame with its first state frame, also one built while no
 * HUD was listening.
 */
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createWsHub } from "../src/server/wsHub.js";
import type { AppSnapshot, ExoLiveDTO } from "../src/shared/types.js";

const servers: http.Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

async function hubOnPort() {
  const hub = createWsHub({ getSnapshot: () => ({ port: 1, bodies: [] }) as unknown as AppSnapshot, lanKey: null, isOwnLanHost: () => false });
  const server = http.createServer();
  servers.push(server);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { hub, port: (server.address() as AddressInfo).port };
}

function collect(port: number, channel: string, n: number): Promise<{ type: string; payload: unknown }[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?channel=${channel}`);
    const got: { type: string; payload: unknown }[] = [];
    const t = setTimeout(() => {
      ws.close();
      resolve(got);
    }, 1500);
    ws.on("message", (raw) => {
      got.push(JSON.parse(String(raw)));
      if (got.length >= n) {
        clearTimeout(t);
        ws.close();
        resolve(got);
      }
    });
    ws.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

const live = (heading: number) => ({ exoOrganicOverlay: null, exoMinimap: { headingDeg: heading, marks: [] } }) as unknown as ExoLiveDTO;

describe("the radar frame for a HUD that connects later", () => {
  it("comes with the first state frame, even when it was built with no HUD listening", async () => {
    const { hub, port } = await hubOnPort();
    hub.broadcastExoLive(live(90));
    const frames = await collect(port, "hud", 2);
    expect(frames.map((f) => f.type)).toEqual(["state", "exoLive"]);
    expect((frames[1]!.payload as { exoMinimap: { headingDeg: number } }).exoMinimap.headingDeg).toBe(90);
    // The state frame itself has no radar.
    expect(Object.keys(frames[0]!.payload as object)).not.toContain("exoMinimap");
  });

  it("with no radar frame kept, a HUD gets an empty one, so it drops a radar it kept from before (review 2026-12-10)", async () => {
    const { port } = await hubOnPort();
    const frames = await collect(port, "hud", 2);
    expect(frames.map((f) => f.type)).toEqual(["state", "exoLive"]);
    expect(frames[1]!.payload).toEqual({ exoOrganicOverlay: null, exoMinimap: null });
  });

  it("an app socket gets no radar frame", async () => {
    const { hub, port } = await hubOnPort();
    hub.broadcastExoLive(live(45));
    const frames = await collect(port, "app", 2);
    expect(frames.map((f) => f.type)).toEqual(["state"]);
  });
});
