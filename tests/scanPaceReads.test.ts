/** Two readers of the same grown journal at once (routeSystemRoutes.ts asks for both) count its new lines once. */
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { scanDoneHere } from "../src/server/scanPace.js";

it("counts each line once", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-pace-"));
  try {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const file = path.join(dir, `Journal.${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T000000.01.log`);
    const line = (o: object) => `${JSON.stringify({ timestamp: d.toISOString(), SystemAddress: 1, ...o })}\n`;
    writeFileSync(file, line({ event: "FSDJump", StarSystem: "A" }));
    expect(await scanDoneHere(dir, 1)).toEqual([]);
    appendFileSync(file, line({ event: "SAAScanComplete", BodyID: 4 }));
    await Promise.all([scanDoneHere(dir, 1), scanDoneHere(dir, 1)]);
    expect(await scanDoneHere(dir, 1)).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
