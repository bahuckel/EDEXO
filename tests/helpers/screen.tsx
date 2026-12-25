/** A window of the app in a test: rendered with its toasts and questions, the requests answered by a table. */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { UiFeedbackProvider } from "../../src/client/ui/feedback";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Screen {
  host: HTMLDivElement;
  show: (el: ReactElement) => Promise<void>;
  button: (text: string) => HTMLButtonElement | undefined;
  click: (b: HTMLElement | undefined | null) => Promise<void>;
  text: () => string;
  close: () => void;
}

export const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });

export function screen(): Screen {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  return {
    host,
    show: async (el) => {
      act(() => root.render(<UiFeedbackProvider>{el}</UiFeedbackProvider>));
      await settle();
    },
    // Toasts and questions are drawn at the end of the page, outside the host.
    button: (text) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text),
    click: async (b) => {
      if (!b) throw new Error("no such button");
      act(() => b.click());
      await settle();
    },
    text: () => document.body.textContent ?? "",
    close: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/** Every request asked, in order; `answer` gives the body, a number is an error status, null a dropped connection. */
export function answerWith(answer: (url: string, init?: RequestInit) => unknown): { url: string; init?: RequestInit }[] {
  const asked: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, init });
    const body = answer(url, init);
    if (body === null) throw new TypeError("Failed to fetch");
    if (typeof body === "number") return new Response("{}", { status: body });
    return new Response(JSON.stringify(body ?? {}), { status: 200 });
  });
  return asked;
}
