/** Has anyone logged a system: EDSM and Spansh asked themselves (src/server/systemLogged.ts), and the answer in words. */
import { describe, expect, it } from "vitest";
import { createHttpGate } from "../src/server/colonize/httpGate.js";
import { edsmFirstLogged, FAILED_FOR_MS, LOGGED_AT_ONCE, NONE_FOR_MS, SystemLoggedLookup } from "../src/server/systemLogged.js";
import type { SystemLogged } from "../src/shared/dto/systemLogged.js";
import { loggedPending, loggedWords, someoneLogged } from "../src/shared/systemLoggedWords.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const NOT_THERE = () => json({ error: "Could not find record with id64 7" }, 404);
const A = { name: "Testu AA-A h4", address: "7" };
const B = { name: "Testu AA-A h5", address: "8" };

/** EDSM with the systems `edsm` (by name), Spansh with those of `spansh` (by address); each call's URL in `asked`. */
function services(edsm: () => Response, spansh: (address: string) => Response = NOT_THERE, bodies: () => Response = () => json({})) {
  const asked: string[] = [];
  let at = 1_000;
  const fetchImpl = (async (url: string) => {
    asked.push(decodeURIComponent(String(url)).replaceAll("+", " "));
    if (String(url).includes("spansh")) return spansh(String(url).split("/").pop()!);
    return String(url).includes("/bodies") ? bodies() : edsm();
  }) as unknown as typeof fetch;
  const gate = () => createHttpGate({ concurrency: 1, fetchImpl });
  const lookup = new SystemLoggedLookup({ edsm: gate(), spansh: gate(), now: () => at });
  return { lookup, asked, wait: (ms: number) => (at += ms) };
}

describe("asking EDSM and Spansh whether they have a system", () => {
  it("tells one that only EDSM has, with who logged it first", async () => {
    const { lookup, asked } = services(
      () => json([{ name: "testu aa-a H4", id: 1 }]),
      NOT_THERE,
      () => json({ bodies: [{ discovery: { commander: "Second", date: "2021-01-01 10:00:00" } }, { discovery: { commander: "Jameson", date: "2020-07-23 14:04:41" } }] }),
    );
    expect(lookup.answer(A.address)).toBeUndefined();
    const done = lookup.request([A, B]);
    expect(lookup.answer(A.address)).toEqual({ edsm: { state: "asking" }, spansh: { state: "asking" } });
    await done;
    expect(lookup.answer(A.address)).toEqual({ edsm: { state: "known", by: "Jameson", on: "2020-07-23" }, spansh: { state: "none" } });
    expect(lookup.answer(B.address)).toEqual({ edsm: { state: "none" }, spansh: { state: "none" } });
    // One question to EDSM for both names, one more for the system it has; Spansh by address.
    expect(asked.filter((u) => u.includes("edsm") && !u.includes("/bodies"))).toHaveLength(1);
    expect(asked.filter((u) => u.includes("/bodies"))).toEqual([expect.stringContaining("systemName=Testu AA-A h4")]);
    expect(asked.filter((u) => u.includes("spansh")).map((u) => u.split("/").pop())).toEqual(["7", "8"]);
  });

  it("does not call a system unknown when a service gave no proper answer", async () => {
    for (const bad of [() => json({}), () => json({ msg: "?" }), () => json([], 500), () => new Response("<html>")]) {
      const { lookup } = services(bad, () => json({ detail: "Not Found" }, 404));
      await lookup.request([A]);
      expect(lookup.answer(A.address)).toEqual({ edsm: { state: "failed" }, spansh: { state: "failed" } });
    }
    const { lookup } = services(() => json([{ name: A.name }]), () => json({ record: { id64: 7, bodies: [{ type: "Star" }] } }), () => json({}, 500));
    await lookup.request([A]);
    expect(lookup.answer(A.address)).toEqual({ edsm: { state: "known" }, spansh: { state: "known" } });
  });

  it("tells a visit without a scan (EDSM) from a name that a plotted route left (Spansh)", async () => {
    for (const record of [{ id64: 7 }, { id64: 7, bodies: [] }]) {
      const { lookup } = services(() => json([{ name: A.name }]), () => json({ record }), () => json({ name: A.name, bodies: [] }));
      await lookup.request([A]);
      expect(lookup.answer(A.address)).toEqual({ edsm: { state: "known", unscanned: true }, spansh: { state: "name" } });
    }
  });

  it("keeps a yes, asks a no again after an hour and a failure after a minute", async () => {
    let known = false;
    const { lookup, asked, wait } = services(
      () => json(known ? [{ name: A.name }] : []),
      () => json({}, 500),
    );
    const calls = (host: string) => asked.filter((u) => u.includes(host) && !u.includes("/bodies")).length;
    await lookup.request([A]);
    await lookup.request([A]);
    expect([calls("edsm"), calls("spansh")]).toEqual([1, 1]);
    wait(FAILED_FOR_MS);
    const again = lookup.request([A]);
    // What was known stays shown while it is asked again.
    expect(lookup.answer(A.address)).toEqual({ edsm: { state: "none" }, spansh: { state: "failed" } });
    await again;
    expect([calls("edsm"), calls("spansh")]).toEqual([1, 2]);
    known = true;
    wait(NONE_FOR_MS);
    await lookup.request([A]);
    expect(lookup.answer(A.address)!.edsm).toEqual({ state: "known" });
    wait(NONE_FOR_MS * 10);
    await lookup.request([A]);
    expect(calls("edsm")).toBe(2);
  });

  it("asks for no more than a handful at once", async () => {
    const { lookup, asked } = services(() => json([]));
    await lookup.request(Array.from({ length: LOGGED_AT_ONCE + 5 }, (_, i) => ({ name: `Testu AA-A h${i}`, address: String(i) })));
    expect(asked.filter((u) => u.includes("spansh"))).toHaveLength(LOGGED_AT_ONCE);
  });

  it("reads the first day a body was logged, whatever is missing", () => {
    expect(edsmFirstLogged({ bodies: [{ discovery: null }, { discovery: { date: "2020-07-23 14:04:41" } }] })).toEqual({ on: "2020-07-23" });
    expect(edsmFirstLogged({ bodies: [] })).toEqual({ unscanned: true });
    expect(edsmFirstLogged(null)).toEqual({});
  });
});

describe("the answer in words", () => {
  const say = (edsm: SystemLogged["edsm"], spansh: SystemLogged["spansh"]) => loggedWords({ edsm, spansh });
  it("says who has it, who has not and who has yet to answer", () => {
    expect(say({ state: "known", by: "Jameson", on: "2020-07-23" }, { state: "none" })).toBe("already logged: EDSM (Jameson, 2020-07-23), not on Spansh");
    expect(say({ state: "known" }, { state: "known" })).toBe("already logged: EDSM and Spansh");
    expect(say({ state: "known", unscanned: true }, { state: "none" })).toBe("already logged: EDSM (nothing scanned), not on Spansh");
    expect(say({ state: "none" }, { state: "name" })).toBe("not on EDSM, only the name on Spansh");
    expect(say({ state: "none" }, { state: "none" })).toBe("not on EDSM or Spansh");
    expect(say({ state: "asking" }, { state: "asking" })).toBe("asking EDSM and Spansh…");
    expect(say({ state: "asking" }, { state: "none" })).toBe("not on Spansh, asking EDSM…");
    expect(say({ state: "failed" }, { state: "none" })).toBe("not on Spansh, no answer from EDSM yet");
    expect(say({ state: "failed" }, { state: "failed" })).toBe("no answer from EDSM or Spansh yet");
  });
  it("knows a logged one and a pending one", () => {
    const l = (edsm: SystemLogged["edsm"]["state"], spansh: SystemLogged["edsm"]["state"]) => ({ edsm: { state: edsm }, spansh: { state: spansh } });
    expect([someoneLogged(undefined), someoneLogged(l("none", "name")), someoneLogged(l("none", "known"))]).toEqual([false, false, true]);
    expect([loggedPending(undefined), loggedPending(l("none", "failed")), loggedPending(l("asking", "known"))]).toEqual([false, false, true]);
  });
});
