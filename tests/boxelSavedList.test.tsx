/**
 * @vitest-environment jsdom
 *
 * The Boxels side list and the summary above the table: they count the same systems, and a catalogue star's number,
 * which no system is called by, is named as what it is.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { BoxelSummary } from "../src/client/boxel/BoxelMainNotes";
import { BoxelSavedList } from "../src/client/boxel/BoxelSavedList";
import { boxelSources } from "../src/client/boxel/boxelSources";
import type { BoxelTableRowDTO, SavedBoxelDTO } from "../src/shared/boxel";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const boxel = (extra: Partial<SavedBoxelDTO> = {}): SavedBoxelDTO => ({
  id: "1", lastSystem: "Testo AB-C d1-4", sector: "Testo", boxel: "AB-C d1", prefix: "Testo AB-C d1-", end: 4, addedAt: "", flown: 3, skipped: [],
  endKnown: true, probe: null, bodiesScanned: 0, bodiesTotal: null, notable: 0, current: false, total: 3, catalogue: 2, next: null, ...extra,
});
const list = (b: SavedBoxelDTO) =>
  act(() =>
    root.render(
      <BoxelSavedList
        saved={[b]} sideShown={[b]} sideTab="saved" sideQuery="" ids={[]} tick={() => {}} only={() => {}} looked={new Map()} running={false}
        copied={null} copyText={() => {}} lookUpBoxel={() => {}} patch={async () => null} addBoxel={() => {}} remove={() => {}}
      />,
    ),
  );

describe("a saved boxel with catalogue stars", () => {
  it("reads as whole when its own systems are flown, and says what the others are", () => {
    list(boxel());
    const count = host.querySelector(".boxel-side__count")!;
    expect(count.textContent).toContain("3 / 3 flown · 2 catalogue");
    expect(count.querySelector("span[title]")!.getAttribute("title")).toContain("no system is called by these boxel names");
    expect(host.querySelector<HTMLElement>(".boxel-side__bar > span")!.style.width).toBe("100%");
  });

  it("has a full bar with nothing but catalogue stars in it", () => {
    list(boxel({ flown: 0, total: 0, end: 1 }));
    expect(host.querySelector<HTMLElement>(".boxel-side__bar > span")!.style.width).toBe("100%");
  });

  it("says nothing of them where there are none", () => {
    list(boxel({ catalogue: undefined }));
    expect(host.textContent).not.toContain("catalogue");
  });

  it("is counted the same above the table", () => {
    const rows = [0, 1, 2, 3, 4].map((n) => ({ n, flown: n > 1, ...(n < 2 ? { catalogue: true } : {}) }) as BoxelTableRowDTO);
    act(() => root.render(<BoxelSummary ticked={[boxel()]} sources={boxelSources(rows)} rowCount={rows.length} />));
    expect(host.textContent).toContain("/ 3 flown · 2 catalogue");
  });
});
