import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
  data/engineering/engineering.json (1.4.7, built by docs/perf/build_engineering.py): every name one part of the file
  points at must exist in the part it points into, so the Engineering tab never shows a blank.
*/
const data = JSON.parse(readFileSync(path.join(process.cwd(), "data", "engineering", "engineering.json"), "utf8")) as {
  format: number;
  sources: { name: string; commit: string }[];
  materials: Record<string, { name: string; kind: string; grade: number | null }>;
  blueprints: Record<string, { name: string; grades: { mats: Record<string, number> }[] }>;
  effects: Record<string, { name: string; mats: Record<string, number> }>;
  moduleTypes: Record<string, { blueprints: string[]; effects: string[]; engineers: Record<string, Record<string, number>> }>;
  modules: Record<string, { mtype: string }>;
  engineers: Record<string, { id: number; onFoot: boolean }>;
  synthesis: { type: string; grade: string; ingredients: Record<string, number> }[];
  broker: { broker: string; item: string; ingredients: Record<string, number> }[];
  onFoot: { ingredients: Record<string, number>; engineers: string[] }[];
  microResources: Record<string, { name: string }>;
  armourType: string;
};

describe("engineering data (data/engineering/engineering.json)", () => {
  it("names its sources at fixed versions", () => {
    expect(data.format).toBe(1);
    expect(data.sources.map((s) => s.name)).toEqual(["EDSY", "coriolis-data", "EDDI", "FDevIDs", "EDEngineer"]);
    for (const s of data.sources) expect(s.commit).toMatch(/^[0-9a-f]{12}$/);
  });

  it("has every material a blueprint or experimental effect asks for", () => {
    for (const [k, b] of Object.entries(data.blueprints))
      for (const g of b.grades) for (const m of Object.keys(g.mats)) expect(data.materials[m], `${k} ${m}`).toBeDefined();
    for (const [k, e] of Object.entries(data.effects)) for (const m of Object.keys(e.mats)) expect(data.materials[m], `${k} ${m}`).toBeDefined();
  });

  it("has every blueprint, effect and engineer a module type names", () => {
    for (const [k, t] of Object.entries(data.moduleTypes)) {
      for (const b of t.blueprints) expect(data.blueprints[b], `${k} ${b}`).toBeDefined();
      for (const f of t.effects) expect(data.effects[f], `${k} ${f}`).toBeDefined();
      for (const [b, engs] of Object.entries(t.engineers)) {
        expect(t.blueprints, `${k} ${b}`).toContain(b);
        for (const [e, g] of Object.entries(engs)) {
          expect(data.engineers[e], `${k} ${b} ${e}`).toBeDefined();
          expect(g).toBeGreaterThanOrEqual(1);
          expect(g).toBeLessThanOrEqual(5);
        }
      }
    }
    for (const [k, m] of Object.entries(data.modules)) expect(data.moduleTypes[m.mtype], k).toBeDefined();
    expect(data.moduleTypes[data.armourType]).toBeDefined();
  });

  it("keeps ingredients as journal names, or as a commodity's name after '@'", () => {
    const known = (k: string) => k.startsWith("@") || data.materials[k] !== undefined || data.microResources[k] !== undefined;
    for (const r of [...data.synthesis, ...data.broker, ...data.onFoot])
      for (const k of Object.keys(r.ingredients)) expect(known(k), k).toBe(true);
    // The ones the Laboratory already shows: FSD injection and AFM refill, three grades each.
    for (const t of ["FSD Injection", "AFM Refill"])
      expect(data.synthesis.filter((s) => s.type === t).map((s) => s.grade)).toEqual(["Basic", "Standard", "Premium"]);
  });

  it("has a place for every engineer and only usable traders and brokers (data/engineering/stations.json)", () => {
    const st = JSON.parse(readFileSync(path.join(process.cwd(), "data", "engineering", "stations.json"), "utf8")) as {
      fields: string[];
      traders: unknown[][];
      brokers: unknown[][];
      engineerSystems: Record<string, unknown>;
    };
    for (const e of Object.values(data.engineers) as unknown as { systemAddress: number }[])
      expect(st.engineerSystems[String(e.systemAddress)], String(e.systemAddress)).toBeDefined();
    const kind = st.fields.indexOf("kind");
    const state = st.fields.indexOf("state");
    for (const r of st.traders) expect([null, "raw", "manufactured", "encoded"]).toContain(r[kind]);
    for (const r of st.brokers) expect(["human", "guardian"]).toContain(r[kind]);
    for (const r of [...st.traders, ...st.brokers]) expect(String(r[state] ?? "")).not.toMatch(/construction/i);
    expect(st.traders.length).toBeGreaterThan(1000);
    expect(st.brokers.length).toBeGreaterThan(1000);
  });

  it("covers the ship and on-foot engineers", () => {
    const all = Object.values(data.engineers);
    expect(all.filter((e) => !e.onFoot).length).toBeGreaterThanOrEqual(25);
    expect(all.filter((e) => e.onFoot).length).toBeGreaterThanOrEqual(13);
  });
});
