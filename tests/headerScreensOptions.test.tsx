/**
 * @vitest-environment jsdom
 * Options opens over the whole window (client/header/HeaderScreens.tsx): the header it belongs to is hidden while a
 * screen is in front in a tab, and a link on such a screen opens Options too.
 */
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { HeaderScreens } from "../src/client/header/HeaderScreens";
import { screen } from "./helpers/screen";

vi.mock("../src/client/OptionsModal", () => ({ MapOptionsModal: () => <div data-testid="options" /> }));
const s = screen();
afterEach(() => s.close());

it("is drawn on the page itself, not inside the header", async () => {
  const props = { snap: { bodies: [], photoStamp: {} }, optionsOpen: true, setOptionsOpen: () => {}, feeder: {} };
  await s.show(<HeaderScreens {...(props as unknown as ComponentProps<typeof HeaderScreens>)} />);
  await vi.waitFor(() => expect(document.querySelector('[data-testid="options"]')).not.toBeNull());
  expect(document.querySelector('[data-testid="options"]')!.parentElement).toBe(document.body);
});
