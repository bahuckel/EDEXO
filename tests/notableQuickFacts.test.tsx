// @vitest-environment jsdom
/**
 * The facts of a notable body that was clicked are that body's own: another system opened on the main screen has bodies
 * with the same numbers, and puts the card away.
 */
import { act, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeaderBar, NOTABLE_QUICK_EVENT } from "../src/client/HeaderBar";
import { HeaderScreens } from "../src/client/header/HeaderScreens";
import { GameStateStore } from "../src/server/gameState.js";
import { buildSnapshot } from "../src/server/snapshot.js";
import type { AppSnapshot, NotableBodyInfo } from "../src/shared/types";
import { answerWith, screen, type Screen } from "./helpers/screen";

interface Card {
  detail: { title?: string } | null;
  records?: unknown[];
  fallbackTitle: string;
}
const cards = vi.hoisted(() => ({ now: null as Card | null }));
vi.mock("../src/client/HeaderArt", () => ({ HeaderArt: () => null }));
vi.mock("../src/client/PlanetQuickFactsPopup", () => ({
  PlanetQuickFactsPopup: (p: Card) => {
    cards.now = p;
    return <div data-testid="facts">{p.fallbackTitle}</div>;
  },
}));

const notable: NotableBodyInfo = { bodyName: "Smoke Colony A 2", bodyLabelShort: "A 2", systemAddress: 1, bodyId: 4, tag: "Water world", dssMapped: false };
let s: Screen;
beforeEach(() => {
  cards.now = null;
  answerWith(() => ({}));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

it("never come from another system's map", async () => {
  const show = (systemAddress: number) =>
    s.show(
      <HeaderScreens
        {...({
          snap: {
            bodies: [],
            photoStamp: {},
            systemMap: { systemAddress, detailsByBodyId: { "4": { title: `Body 4 of ${systemAddress}` } } },
            notices: { recordMarks: [{ systemAddress: 2, bodyId: 4 }] },
          },
          feeder: {},
          notableQuick: { notable, x: 0, y: 0 },
        } as unknown as ComponentProps<typeof HeaderScreens>)}
      />,
    );
  await show(1);
  await vi.waitFor(() => expect(cards.now?.detail?.title).toBe("Body 4 of 1"));
  expect(cards.now!.records).toEqual([]);
  await show(2);
  expect(cards.now!.detail).toBeNull();
});

it("are put away when another system is opened", async () => {
  const base = buildSnapshot(new GameStateStore(), null, "", "127.0.0.1", 0, [], 1);
  const show = (viewingSystemAddress: number | null) =>
    s.show(
      <HeaderBar
        snap={{ ...base, viewingSystemAddress } as AppSnapshot}
        connected
        encyclopediaSpawnCompare={null}
        onOpenSystemMap={() => {}}
      />,
    );
  await show(null);
  act(() => void window.dispatchEvent(new CustomEvent(NOTABLE_QUICK_EVENT, { detail: { notable, x: 1, y: 1 } })));
  await vi.waitFor(() => expect(document.querySelector('[data-testid="facts"]')).not.toBeNull());
  await show(2);
  expect(document.querySelector('[data-testid="facts"]')).toBeNull();
});
