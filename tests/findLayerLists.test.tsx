/** @vitest-environment jsdom */
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useFindBox } from "../src/client/galaxyMap/useFindBox";
import type { ExtraData } from "../src/client/galaxyMap/mapTypes";
import type { GalaxyLayerKind } from "../src/shared/galaxyLayers.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The Find box asks for each small layer list once, however fast one types and however the answers come in. */
it("asks for each layer list once while they are still loading", async () => {
  const asked: string[] = [];
  const answers: (() => void)[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      const kind = /layers\?kind=(\w+)/.exec(url)?.[1];
      if (!kind) return Promise.resolve({ ok: false });
      asked.push(kind);
      return new Promise((resolve) => {
        answers.push(() => resolve({ ok: true, json: async () => ({ kind, points: [] }) }));
      });
    }),
  );
  function Box({ text }: { text: string }) {
    const [extraData, setExtraData] = useState<ExtraData>({} as ExtraData);
    const layerAsked = useRef(new Set<GalaxyLayerKind>());
    const engine = useRef(null);
    useFindBox({ findText: text, setFind: () => {}, regionAnchors: [], extraData, setExtraData, layerAsked, engine });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  for (const text of ["bl", "bla", "blaa"]) await act(async () => root.render(<Box text={text} />));
  for (const answer of answers.splice(0)) await act(async () => answer());
  expect(asked.sort()).toEqual(["bookmarks", "ggg", "guardian", "helium", "planetary", "thargoid"]);
  await act(async () => root.unmount());
});
