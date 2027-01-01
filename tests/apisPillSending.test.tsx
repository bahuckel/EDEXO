// @vitest-environment jsdom
/** The APIs list says what becomes of an event whose sending failed: kept by EDEXO-API and EDSM, not by EDDN. */
import { afterEach, expect, it, vi } from "vitest";
import type { AppSnapshot } from "@shared/types";
import { ApisPill } from "../src/client/ApisPill";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen;
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

it("does not promise that a failed event to EDDN is kept", async () => {
  const none = { ok: 0, failed: 0, lastOkAt: null, lastErrAt: null, lastError: null };
  const failed = { ...none, failed: 1, lastErrAt: 9_000, lastError: "HTTP 503" };
  answerWith((url) => (url === "/api/apis" ? { at: 10_000, services: ["eddn", "edexo-api", "edsm"].map((id) => ({ id, received: none, sent: failed })) } : { ok: false }));
  s = screen();
  await s.show(
    <ApisPill snap={{ eddnUpload: { enabled: true }, edexoApiUpload: { enabled: true, pending: 1 }, edsmUpload: { enabled: true } } as unknown as AppSnapshot} />,
  );
  await s.click(document.querySelector<HTMLElement>('[data-testid="apis-pill"]'));
  const row = (id: string) => document.querySelector(`[data-testid="apis-sends-${id}"]`)!.textContent;
  expect(row("edexo-api")).toContain("Kept and tried again");
  expect(row("edsm")).toContain("sends it again");
  expect(row("eddn")).toContain("HTTP 503");
  expect(row("eddn")).toContain("then dropped");
  expect(row("eddn")).not.toContain("Kept");
});
