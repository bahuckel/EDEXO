/** What the settings panels send (src/client/options/postSetting.ts), against the server's own JSON reader. */
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { postSetting } from "../src/client/options/postSetting.js";

describe("a setting sent to the server", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** "Forget key" sent the text "null", which the server refuses: the key stayed. */
  it("a DELETE arrives, without a body", async () => {
    const app = express();
    app.use(express.json());
    app.post("/x", (req, res) => void res.json({ ok: true, got: req.body as unknown }));
    app.delete("/x", (req, res) => void res.json({ ok: true, length: req.headers["content-length"] ?? "none" }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (p: string, init?: RequestInit) => real(`http://127.0.0.1:${(server.address() as AddressInfo).port}${p}`, init));
    try {
      expect(await postSetting("/x", null, "DELETE")).toEqual({ ok: true, length: "none" });
      expect(await postSetting("/x", { on: true })).toEqual({ ok: true, got: { on: true } });
    } finally {
      server.close();
    }
  });
});
