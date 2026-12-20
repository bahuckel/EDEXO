// @vitest-environment jsdom
/**
 * Engineer search and Merc Coin on the engineer cards (owner 2026-12-20: "Module and name search for engineers";
 * "Marsha Hicks shows up in EDEXO but not Merc Coin"), and the module-type filter's short names.
 */
import { readFileSync } from "node:fs";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EngineersView, engineerModules } from "../src/client/engineering/EngineersView";
import { engineerMatches, mercBlueprints, mercText, moduleTypeMatches, textMatches } from "../src/client/engineering/engSearch";
import { click, engData, engReply, mount } from "./helpers/engFixture";

const data = engData();

describe("engSearch", () => {
  it("matches a word's start for short text and anywhere for longer", () => {
    expect(textMatches("Beam Lasers", "las")).toBe(true);
    expect(textMatches("High Capacity", "pa")).toBe(false);
    expect(textMatches("High Capacity", "pacity")).toBe(true);
  });

  it("finds module types by name, short name and blueprint", () => {
    expect(moduleTypeMatches(data, "cfsd", "fsd")).toBe(true);
    expect(moduleTypeMatches(data, "ifs", "fuel scoop")).toBe(true);
    expect(moduleTypeMatches(data, "ifs", "scoop rate")).toBe(true);
    expect(moduleTypeMatches(data, "iafmu", "afmu")).toBe(true);
    expect(moduleTypeMatches(data, "cfsd", "scoop")).toBe(false);
  });

  it("finds engineers by name, base or system", () => {
    expect(engineerMatches(data, "Marsha Hicks", "marsha")).toBe(true);
    expect(engineerMatches(data, "Marsha Hicks", "tir")).toBe(true);
    expect(engineerMatches(data, "Marsha Hicks", "watchtower")).toBe(true);
    expect(engineerMatches(data, "Marsha Hicks", "felicity")).toBe(false);
  });

  it("names Marsha Hicks's Merc Coin fuel scoop blueprint with its coins a roll", () => {
    const m = mercBlueprints(data, "ifs", "Marsha Hicks");
    expect(m.map((x) => [x.name, x.grade])).toEqual([["Scoop Rate Enhanced", 5]]);
    expect(mercText(m)).toBe("Scoop Rate Enhanced: G1 10, G2 15, G3 20, G4 25, G5 30 Merc Coin a roll");
    // Bill Turner rolls it to G3: his line stops there.
    expect(mercText(mercBlueprints(data, "ifs", "Bill Turner"))).toBe("Scoop Rate Enhanced: G1 10, G2 15, G3 20 Merc Coin a roll");
    expect(engineerModules(data).get("Marsha Hicks")!.find((x) => x.mtype === "ir")!.merc).toEqual([]);
  });
});

describe("the Engineers view's search", () => {
  let mnt: ReturnType<typeof mount>;
  beforeEach(() => {
    localStorage.clear();
    mnt = mount();
  });
  afterEach(() => mnt.unmount());

  const type = async (text: string) => {
    const box = mnt.host.querySelector<HTMLInputElement>(".eng-search")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const names = () => [...mnt.host.querySelectorAll(".eng-engcard__name")].map((n) => n.textContent);

  it("shows the Merc Coin tag on Marsha Hicks's fuel scoops", () => {
    mnt.render(<EngineersView data={data} reply={engReply({})} />);
    const card = [...mnt.host.querySelectorAll(".eng-engcard")].find((c) => c.textContent?.includes("Marsha Hicks"))!;
    const scoop = [...card.querySelectorAll("li")].find((l) => l.textContent?.includes("Fuel Scoops"))!;
    expect(scoop.querySelector(".eng-badge.is-merc")?.textContent).toBe("Merc Coin");
    expect(scoop.querySelector(".eng-badge.is-merc")?.getAttribute("title")).toContain("Scoop Rate Enhanced: G1 10");
  });

  it("finds by module (only the matching lines), by name (all their modules) and says when nothing matches", async () => {
    mnt.render(<EngineersView data={data} reply={engReply({})} />);
    await type("scoop");
    expect(names()).toEqual(["Marsha Hicks", "Lori Jameson", "Bill Turner"]);
    expect([...mnt.host.querySelectorAll(".eng-engcard__mods li")].every((l) => l.textContent?.includes("Fuel Scoops"))).toBe(true);
    await type("marsha");
    expect(names()).toEqual(["Marsha Hicks"]);
    expect(mnt.host.querySelectorAll(".eng-engcard__mods li").length).toBeGreaterThan(1);
    await type("merc");
    expect(names()).toContain("Marsha Hicks");
    expect([...mnt.host.querySelectorAll(".eng-engcard__mods li")].every((l) => l.querySelector(".is-merc"))).toBe(true);
    await type("zzzz");
    expect(mnt.host.textContent).toContain("No engineer, module or blueprint matches “zzzz”.");
  });

  it("searches the Unlocks too, by name or by a module they work on", async () => {
    mnt.render(<EngineersView data={data} reply={engReply({})} />);
    await click([...mnt.host.querySelectorAll("button")].find((b) => b.textContent === "Unlocks")!);
    await type("scoop");
    expect(names().sort()).toEqual(["Bill Turner", "Lori Jameson", "Marsha Hicks"]);
    await type("felicity");
    expect(names()).toEqual(["Felicity Farseer"]);
  });
});

describe("themed fields (owner 2026-12-20: no white fields)", () => {
  it("gives every field and bare button the scheme's colours at no weight", () => {
    const css = readFileSync("src/client/styles/primitives.css", "utf8");
    expect(css).toMatch(/:where\(input:not\([^)]*\), textarea, select\) \{[^}]*background-color: var\(--field-bg\)/);
    expect(css).toMatch(/:where\(button:not\(\[class\]\)\) \{[^}]*border: 1px solid var\(--accent-a35\)/);
    expect(readFileSync("src/client/styles/ui-styles.css", "utf8")).toMatch(/html\[data-ui-style="nebula"\] \{\s*--field-bg:/);
  });
});
