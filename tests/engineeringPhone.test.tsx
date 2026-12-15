// @vitest-environment jsdom
/**
 * The engineers under a module on a phone (Fable review 2026-12-15 G6): at 420 px the five-column table wrapped the
 * names a word a line and the distance left the screen. Under 600 px each engineer is two lines (engineering.css): the
 * name and the distance, then the grade, the standing and the base. The grid places the cells by their order, so the
 * order is pinned here; the layout itself was measured headless at 420 and 600 px (commit map).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { BlueprintPanel } from "../src/client/engineering/ModulesView";
import { engData, engReply, mount, unlock } from "./helpers/engFixture";

const data = engData();
const css = readFileSync("src/client/styles/engineering.css", "utf8");
let view: ReturnType<typeof mount> | null = null;

afterEach(() => {
  view?.unmount();
  view = null;
});

describe("the engineers on a phone (Fable review G6)", () => {
  it("are a table whose rows hold name, grade, standing, base and distance in that order", () => {
    data.engineers["Felicity Farseer"]!.coords = { x: 0, y: 0, z: 19785 };
    const reply = engReply({}, { x: 0, y: 0, z: 0 });
    unlock(data, reply, "Felicity Farseer", 5);
    view = mount();
    view.render(<BlueprintPanel data={data} reply={reply} mtype="ct" blueprint="Engine_Dirty" fromGrade={2} onMaterial={() => {}} />);
    const table = view.host.querySelector("table.eng-engs.eng-engs--offers");
    expect(table).not.toBeNull();
    const farseer = [...table!.querySelectorAll("tr")].find((tr) => tr.textContent?.includes("Felicity Farseer"))!;
    const cells = [...farseer.querySelectorAll(":scope > td")].map((td) => td.textContent?.trim() ?? "");
    expect(cells).toHaveLength(5);
    expect(cells[0]).toContain("Felicity Farseer");
    expect(cells[1]).toMatch(/^up to G\d$/);
    expect(cells[2]).toContain("Unlocked");
    expect(cells[3]).toContain("Deciat");
    expect(cells[4]).toBe("19,785 ly");
  });

  it("are two lines each under 600 px", () => {
    const phone = /@media \(max-width: 600px\) \{([\s\S]*?)\n\}/.exec(css.slice(css.indexOf("eng-engs--offers")))?.[1] ?? "";
    expect(phone).toMatch(/\.eng-engs--offers tr \{[^}]*display: grid;/);
    expect(phone).toMatch(/td:nth-child\(1\) \{[^}]*grid-area: 1 \/ 1 \/ 2 \/ 4;/);
    expect(phone).toMatch(/td:nth-child\(5\) \{[^}]*grid-area: 1 \/ 4;/);
    expect(phone).toMatch(/td:nth-child\(4\) \{[^}]*grid-area: 2 \/ 3 \/ 3 \/ 5;/);
  });
});
