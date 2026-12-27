// @vitest-environment jsdom
/** Engineering says which ships are stored on a fleet or a squadron carrier: in the drop-downs, and beside the picked one. */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EngineeringScreen } from "../src/client/engineering/EngineeringScreen";
import { engData, engModule, engReply, engShip, mount, settle, stubFetch } from "./helpers/engFixture";

let view: ReturnType<typeof mount>;
beforeEach(() => {
  view = mount();
  localStorage.clear();
});
afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

async function change(el: HTMLSelectElement, value: string): Promise<void> {
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

it("tags the stored ships, not the one flown, one on its way or one in a station", async () => {
  const [data, reply] = [engData(), engReply()];
  const [FLEET, SQUADRON, STATION] = [3700001024, 3713000192, 128016640];
  reply.state.carriers = { [FLEET]: "fleet", [SQUADRON]: "squadron" };
  const add = (id: number, name: string, marketId: number, inTransit = false) =>
    (reply.state.ships[String(id)] = { ...engShip(id, [engModule(null)]), name, marketId, inTransit, system: "Far" });
  add(1, "Flown", FLEET);
  add(2, "Fleet", FLEET);
  add(3, "Squad", SQUADRON);
  add(4, "Station", STATION);
  add(5, "Coming", FLEET, true);
  reply.state.currentShipId = 1;
  stubFetch((url) => ({ body: url === "/api/engineering/data" ? data : url === "/api/engineering" ? reply : url === "/api/engineering/list" ? { items: [] } : {} }));
  view.render(<EngineeringScreen rev={1} onClose={() => {}} />);
  await settle();
  const pick = view.host.querySelector<HTMLSelectElement>(".eng-shippick select")!;
  const badge = () => view.host.querySelector(".eng-shippick .eng-badge");
  expect([...pick.options].map((o) => o.textContent)).toEqual([
    "Flown · Mandalay (flying)",
    "Fleet · Mandalay [FC] · Far",
    "Squad · Mandalay [SC] · Far",
    "Station · Mandalay · Far",
    "Coming · Mandalay (in transit)",
  ]);
  expect(badge()).toBeNull();
  await change(pick, "ship:2");
  expect([badge()?.textContent, badge()?.getAttribute("title")]).toEqual(["FC", "Stored on a fleet carrier"]);
  await change(pick, "ship:3");
  expect([badge()?.textContent, badge()?.getAttribute("title")]).toEqual(["SC", "Stored on a squadron carrier"]);
  await change(pick, "ship:4");
  expect(badge()).toBeNull();
});
