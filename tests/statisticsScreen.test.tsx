// @vitest-environment jsdom
/** Statistics: the month calendar, a day in quarters of an hour, the cards and the columns over time. */
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StatisticsCalendar } from "../src/client/statistics/Calendar";
import { dayStart, fmtHours, stepLimits, stepOf } from "../src/client/statistics/measures";
import { Overview } from "../src/client/statistics/Overview";
import { StatisticsModal } from "../src/client/StatisticsModal";
import { COUNT_KEYS, QUARTER_MS, sliceStatistics, type CountKey, type StatisticsDTO } from "../src/shared/statisticsWindows";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => localStorage.clear());
function show(what: ReactElement): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => createRoot(host).render(what));
  return host;
}
const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());

const local = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const NOW = local(25, 2);
const row = (t: number, c: Partial<Record<CountKey, number>>): number[] => [Math.floor(t / QUARTER_MS), ...COUNT_KEYS.map((k) => c[k] ?? 0)];

const d: StatisticsDTO = {
  quarters: [row(local(14, 13, 31), { bodies: 12, exobio: 1 }), row(local(14, 13, 46), { bodies: 30 }), row(local(20, 9), { bodies: 5, jumps: 2, ly: 80 })],
  worlds: { names: [], rows: [] },
  species: { names: [{ name: "Tussock Virgam", genus: "Tussock", credits: 14_313_700 }], rows: [[Math.floor(local(14, 13, 31) / QUARTER_MS), 0]] },
  income: [],
  bioSales: [],
  sessions: [
    [local(14, 13), local(14, 14)],
    [local(20, 9), local(20, 10)],
  ],
  commanderBalance: [],
  carriers: [],
  ranks: { explore: null, exobio: null },
  filesRead: 2,
  history: "all",
};

describe("the month calendar", () => {
  it("shows both counts on each day played, Monday first, and opens a day", () => {
    const onDay = vi.fn();
    const host = show(<StatisticsCalendar d={d} nowMs={NOW} month={NOW} day={null} onMonth={() => {}} onDay={onDay} />);
    const days = [...host.querySelectorAll<HTMLElement>("button.stats-day")];
    expect(days.map((x) => [...x.querySelectorAll(".stats-day__n, .stats-day__band")].map((y) => y.textContent!.trim()))).toEqual([
      ["14", "42", "1"],
      ["20", "5", "0"],
    ]);
    // 1 December 2026 is a Tuesday: the second column.
    expect(host.querySelector<HTMLElement>(".stats-day")!.style.gridColumnStart).toBe("2");
    expect(host.querySelectorAll(".stats-day")).toHaveLength(31);
    click(days[0]);
    expect(onDay).toHaveBeenCalledWith(local(14));
  });

  it("puts a day's counts in its 24 hours, in quarters of an hour", () => {
    const host = show(<StatisticsCalendar d={d} nowMs={NOW} month={NOW} day={local(14)} onMonth={() => {}} onDay={() => {}} />);
    const [bodies, exobio] = [...host.querySelectorAll("table.stats-heat")];
    const cell = (t: Element, r: number, h: number) => t.querySelectorAll("tbody tr")[r]!.querySelectorAll("td")[h]!;
    expect(cell(bodies!, 2, 13).textContent).toBe("12");
    expect(cell(bodies!, 3, 13).textContent).toBe("30");
    expect(cell(bodies!, 4, 13).textContent).toBe("42");
    expect(cell(exobio!, 2, 13).textContent).toBe("1");
    // Played and nothing found is not the same as not playing.
    expect(cell(bodies!, 0, 13).className).not.toContain("away");
    expect(cell(bodies!, 0, 5).className).toContain("away");
    expect(host.textContent).toContain("Tussock Virgam");
  });
});

describe("the overview", () => {
  it("lets a card choose the measure, and a column open its day", () => {
    const onDay = vi.fn();
    const from = local(10);
    const host = show(
      <Overview d={d} from={from} to={NOW} now={sliceStatistics(d, from, NOW)} before={null} beforeLabel="" onDay={onDay} onMonth={() => {}} />,
    );
    const heading = () => host.querySelector("h3")!.textContent;
    expect(heading()).toBe("Bodies scanned by day");
    click([...host.querySelectorAll(".stats-card")].find((x) => x.textContent!.startsWith("Jumps")));
    expect(heading()).toBe("Jumps by day");
    click(host.querySelectorAll(".stats-cols__col")[4]);
    expect(onDay).toHaveBeenCalledWith(local(14));
    expect(host.textContent).toContain("Played on 2 of 16 days");
  });

  it("ends the last week where the time shown ends", () => {
    // Up to Tuesday the 15th: the 20th is in the same week and does not count.
    const [from, to] = [new Date(2026, 7, 1).getTime(), local(15)];
    const host = show(<Overview d={d} from={from} to={to} now={sliceStatistics(d, from, to)} before={null} beforeLabel="" onDay={() => {}} onMonth={() => {}} />);
    expect(host.querySelector("h3")!.textContent).toBe("Bodies scanned by week");
    const cols = host.querySelector<HTMLElement>(".stats-cols")!;
    act(() => void cols.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(host.querySelector(".stats-tip strong")!.textContent).toBe("42");
  });

  it("shows nothing played for own dates before the first journal", async () => {
    localStorage.setItem("edexo.filters.statistics.window", JSON.stringify("own"));
    localStorage.setItem("edexo.filters.statistics.own", JSON.stringify({ from: "2026-11-01", to: "2026-11-05" }));
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(url.includes("progress") ? { progress: null } : d)));
    const host = show(<StatisticsModal onClose={() => {}} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    vi.unstubAllGlobals();
    const card = [...host.querySelectorAll(".stats-card")].find((x) => x.textContent!.startsWith("Bodies scanned"))!;
    expect(card.querySelector("strong")!.textContent).toBe("0");
    expect(host.textContent).toContain("Played on 0 of 5 days");
  });
});

describe("colour steps", () => {
  it("parts what was found into fifths, zero apart", () => {
    const limits = stepLimits([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([0, 1, 5, 10].map((v) => stepOf(v, limits))).toEqual([0, 1, 3, 5]);
    // A few small counts still get steps of their own.
    expect([1, 2, 3].map((v) => stepOf(v, stepLimits([1, 1, 1, 2, 3])))).toEqual([1, 2, 3]);
  });
  it("starts a day at midnight across a clock change and reads short times in minutes", () => {
    expect(new Date(dayStart(new Date(2026, 9, 24, 12).getTime(), 2)).getHours()).toBe(0);
    expect([fmtHours(0.5), fmtHours(2), fmtHours(140.4)]).toEqual(["30 min", "2 h", "140 h"]);
  });
});
