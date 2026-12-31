/** A route that waits for something (server/errorText.ts `answered`): what it throws is an answer, not the server's end. */
import express from "express";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { answered } from "../src/server/errorText.js";

it("answers what a waiting route throws with a 500, and leaves an answer already given alone", async () => {
  const app = express();
  app.get("/throws", answered(async () => Promise.reject(new Error("the file is damaged"))));
  app.get("/after", answered(async (_req, res) => {
    res.json({ ok: true });
    throw new Error("too late");
  }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((r) => server.once("listening", r));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const r = await fetch(`${at}/throws`);
    expect([r.status, await r.json()]).toEqual([500, { error: "the file is damaged" }]);
    expect(await (await fetch(`${at}/after`)).json()).toEqual({ ok: true });
  } finally {
    server.close();
  }
});
