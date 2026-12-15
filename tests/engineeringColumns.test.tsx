// @vitest-environment jsdom
/**
 * The module list and its panel side by side whenever the right column has room (Fable review 2026-12-15 G7): the
 * breakpoint was on the window (1,400 px) while the column is what holds them, so at 1,366 px a pick scrolled the list
 * away with 966 px free; and as a pop-up the base .modal-panel rule capped the dialog at 640 px. jsdom lays nothing
 * out: this pins the structure and the rules the layout stands on; the sizes were measured headless (commit map).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ModulesView } from "../src/client/engineering/ModulesView";
import { click, engData, engModule, engReply, engShip, mount } from "./helpers/engFixture";

const data = engData();
const css = readFileSync("src/client/styles/engineering.css", "utf8");
let view: ReturnType<typeof mount> | null = null;

afterEach(() => {
  view?.unmount();
  view = null;
});

describe("the module list and its panel (Fable review G7)", () => {
  it("sit in one container, the right column", async () => {
    view = mount();
    const ship = engShip(7, [engModule({ level: 3, quality: 1 })]);
    view.render(
      <ModulesView
        data={data}
        reply={engReply()}
        ships={[ship]}
        currentId={7}
        ship={ship}
        onShip={() => {}}
        mode="ship"
        onMode={() => {}}
        picture={false}
        onPicture={() => {}}
        canSave={false}
        onAddMany={() => {}}
        onShowList={() => {}}
        onMaterial={() => {}}
      />,
    );
    await click(view.host.querySelector(".eng-modrow--ship"));
    const cols = view.host.querySelector(".eng-ship__right > .eng-ship__cols");
    expect(cols).not.toBeNull();
    expect([...cols!.children].map((c) => c.className)).toEqual(["eng-modlist", "eng-ship__detail"]);
    expect(cols!.querySelector(".eng-ship__detail .eng-detail h3")?.textContent).toBe("FSD 5A");
  });

  it("go side by side by the column's width, not the window's", () => {
    expect(css).toMatch(/\.eng-ship__right \{[^}]*container: eng-right \/ inline-size;/);
    expect(css).toMatch(/@container eng-right \(min-width: 47rem\) \{\s*\.eng-ship__cols \{\s*grid-template-columns: minmax\(20rem, 1fr\) minmax\(26rem, 1\.25fr\);/);
    expect(css).not.toMatch(/@media \(min-width: 1400px\)/);
    // The pop-up as wide as its frame means: the base rule's 640 px cap is lifted.
    expect(css).toMatch(/\.modal-panel--eng \{\s*max-width: min\(96vw, 80rem\);/);
  });
});
