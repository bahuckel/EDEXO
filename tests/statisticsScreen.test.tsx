// @vitest-environment jsdom
/** Statistics: the month calendar, a day in quarters of an hour, the cards and the columns over time. */
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StatisticsCalendar } from "../src/client/statistics/Calendar";
import { dayStart, figure, fmtHours, fmtRate, stepLimits, stepOf } from "../src/client/statistics/measures";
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
  species: { names: [{ name: "Tussock Virgam", genus: "Tussock", credits: 14_313_700 }], rows: [[Math.floor(local(14, 13, 31) / QUARTER_MS), 0, 1]] },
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

const overview = (from: number, to: number, more: { perHour?: boolean; onDay?: (ms: number) => void } = {}): HTMLElement =>
  show(
    <Overview d={d} nowMs={NOW} perHour={false} from={from} to={to} now={sliceStatistics(d, from, to)} before={null} beforeLabel="" onDay={() => {}} onMonth={() => {}} {...more} />,
  );
const cardOf = (host: HTMLElement, name: string) => [...host.querySelectorAll<HTMLElement>(".stats-card")].find((x) => x.querySelector(".stats-card__k")!.textContent === name)!;
const valueIn = (host: HTMLElement, name: string) => cardOf(host, name).querySelector("strong")!.textContent;
const grid = (host: HTMLElement) => [...host.querySelectorAll("table.stats-heat tbody tr")].map((r) => ({ name: r.querySelector("th")!.textContent, cells: [...r.querySelectorAll("td")] }));

describe("the hours of the period", () => {
  it("lists the last seven days in order when that is the period, today last", () => {
    const onDay = vi.fn();
    const host = overview(local(19), NOW, { onDay });
    const rows = grid(host);
    expect(rows.map((r) => r.name)).toEqual(["Sat 19 Dec", "Sun 20 Dec", "Mon 21 Dec", "Tue 22 Dec", "Wed 23 Dec", "Thu 24 Dec", "Fri 25 Dec"]);
    expect(host.textContent).toContain("Day by day: bodies scanned by hour");
    expect(rows[1]!.cells[9]!.title).toBe("Sun 20 Dec 09:00–10:00: 5");
    expect(rows[1]!.cells[9]!.className).not.toContain("away");
    expect(rows[1]!.cells[10]!.title).toContain("not played");
    // It is 02:00 on the last day.
    expect(rows[6]!.cells[1]!.title).toContain("not played");
    expect(rows[6]!.cells[2]!.title).toContain("not yet");
    click(host.querySelectorAll("table.stats-heat tbody th button")[1]);
    expect(onDay).toHaveBeenCalledWith(local(20));
  });

  it("folds a longer period into one week, Monday first", () => {
    const rows = grid(overview(local(10), NOW));
    expect(rows.map((r) => r.name)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    // The 14th was a Monday, the 20th a Sunday.
    expect(rows[0]!.cells[13]!.title).toBe("Mon 13:00–14:00: 42");
    expect(rows[6]!.cells[9]!.title).toBe("Sun 09:00–10:00: 5");
  });
});

describe("days in a row", () => {
  it("says nothing goes on, and when the longest was", () => {
    // Played on the 14th and the 20th; it is the 25th.
    const line = cardOf(overview(local(19), NOW), "Days in a row");
    expect(line.textContent).toBe("Days in a row0 daysyour longest: 1 day, 20 Dec 2026");
  });
});

describe("by the hour, jump and body", () => {
  it("divides every count by the hours played, and leaves time played and the shares alone", () => {
    const host = overview(local(10), NOW, { perHour: true });
    // 47 bodies, 1 plant, 2 jumps and 80 ly in two hours.
    expect(["Bodies scanned", "Exobiology finished", "Jumps", "Distance", "Time played"].map((n) => valueIn(host, n))).toEqual(["23.5/h", "0.5/h", "1/h", "40.0 ly/h", "2 h"]);
    expect(["First discovery share", "Bodies per jump", "Exobiology per 100 jumps"].map((n) => valueIn(host, n))).toEqual(["0%", "23.5", "50"]);
    expect(host.querySelector("h3")!.textContent).toBe("Bodies scanned per hour, by day");
    const cols = host.querySelector<HTMLElement>(".stats-cols")!;
    const key = (k: string) => act(() => void cols.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    key("Home");
    expect(host.querySelector(".stats-tip")!.textContent).toContain("not played");
    for (let i = 0; i < 4; i++) key("ArrowRight");
    expect(host.querySelector(".stats-tip strong")!.textContent).toBe("42/h");
  });

  it("does not rank or draw a day with too few jumps", () => {
    const host = overview(local(10), NOW);
    click(cardOf(host, "Bodies per jump"));
    expect(host.textContent).toContain("Only days with at least 5 jumps.");
    expect(host.querySelectorAll("button.stats-bars__row")).toHaveLength(0);
    expect(grid(host)[6]!.cells[9]!.title).toContain("2 jumps, too few to say");
  });

  it("has no answer without a jump", () => {
    expect(valueIn(overview(local(13), local(16)), "Bodies per jump")).toBe("—");
  });

  it("reads small and large rates", () => {
    expect([0, 0.004, 0.154, 0.5, 4.04, 9.96, 41.6, 1234.5].map(fmtRate)).toEqual(["0", "<0.01", "0.15", "0.5", "4", "10", "41.6", "1,235"]);
    expect([figure(12, null), figure(12, 8)]).toEqual(["12", "1.5/h"]);
  });
});

describe("the overview", () => {
  it("lets a card choose the measure, and a column open its day", () => {
    const onDay = vi.fn();
    const from = local(10);
    const host = overview(from, NOW, { onDay });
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
    const host = overview(from, to);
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

describe("the per hour switch", () => {
  const open = async (minutes: number) => {
    localStorage.setItem("edexo.filters.statistics.window", JSON.stringify("all"));
    localStorage.setItem("edexo.filters.statistics.measure", JSON.stringify("perHour"));
    const short: StatisticsDTO = { ...d, sessions: [[local(14, 13), local(14, 13, minutes)]] };
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(url.includes("progress") ? { progress: null } : short)));
    const host = show(<StatisticsModal onClose={() => {}} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    vi.unstubAllGlobals();
    return host;
  };
  it("shows totals and says why when there was almost no play", async () => {
    const host = await open(1);
    const sw = host.querySelector<HTMLElement>(".stats-switch")!;
    expect(sw.title).toContain("too short");
    expect([...sw.querySelectorAll("button")].map((b) => [b.disabled, b.getAttribute("aria-pressed")])).toEqual([[true, "true"], [true, "false"]]);
    expect(valueIn(host, "Bodies scanned")).toBe("47");
  });
  it("keeps the choice made before when there is enough", async () => {
    const host = await open(30);
    expect(host.querySelector<HTMLButtonElement>(".stats-switch button")!.disabled).toBe(false);
    expect(valueIn(host, "Bodies scanned")).toBe("94/h");
  });
});

describe("colour steps", () => {
  it("parts what was found into fifths, zero apart", () => {
    const limits = stepLimits([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([0, 1, 5, 10].map((v) => stepOf(v, limits))).toEqual([0, 1, 3, 5]);
    // A few small counts still get steps of their own.
    expect([1, 2, 3].map((v) => stepOf(v, stepLimits([1, 1, 1, 2, 3])))).toEqual([1, 2, 3]);
    // Rates below one still part into fifths.
    const shares = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
    expect(shares.map((v) => stepOf(v, stepLimits(shares, false)))).toEqual([0, 1, 1, 2, 3, 4, 5]);
  });
  it("starts a day at midnight across a clock change and reads short times in minutes", () => {
    expect(new Date(dayStart(new Date(2026, 9, 24, 12).getTime(), 2)).getHours()).toBe(0);
    expect([fmtHours(0.5), fmtHours(2), fmtHours(140.4)]).toEqual(["30 min", "2 h", "140 h"]);
  });
});
