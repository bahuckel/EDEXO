/**
 * @vitest-environment jsdom
 *
 * The Boxels table's Main star column (src/client/boxel/boxelColumns.tsx): a system whose star nobody has recorded
 * shows the class its address predicts, marked as such (star predictor step E; owner, 2026-11-24: "show threshold
 * and mark predicted").
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { boxelColumns } from "../src/client/boxel/boxelColumns";
import { predictedStarKeys } from "../src/client/boxel/boxelLabels";
import type { BoxelTableRowDTO } from "../src/shared/boxel";
import { holdsWith } from "./helpers/holds";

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

const main = boxelColumns({
  byId: new Map(),
  orders: new Map(),
  order: new Map(),
  knownMax: new Map(),
  openRow: () => undefined,
  patch: async () => undefined,
  setCutAsk: () => undefined,
}).find((c) => c.key === "main")!;
const row = (extra: Partial<BoxelTableRowDTO>): BoxelTableRowDTO =>
  ({ boxelId: "a", n: 3, name: "Eol Prou AB-C d1-3", flown: false, from: null, mainStar: null, otherStars: [], ...extra }) as BoxelTableRowDTO;
const show = (r: BoxelTableRowDTO) => {
  act(() => root.render(<>{main.render(r)}</>));
  return host.textContent ?? "";
};

describe("the Main star column", () => {
  it("puts the scoop mark after a predicted star: green from 90 %, rings for a likely answer, purple under 10 %", () => {
    // plan-01122026-queue item 2: shared/scoopShare.ts gives the share, the dot tells it at a glance.
    const dot = () => host.querySelector(".boxel-scoop-dot");
    const yes = row({ predictedStar: { cls: "K", right: 0.964, alive: 0.99, scoop: 0.99 } });
    expect(show(yes)).toBe("≈ K");
    expect(dot()!.className).toContain("boxel-scoop-dot--fuel");
    expect(dot()!.getAttribute("title")).toBe(
      "Scoopable: about 99 % of arrival stars predicted like this one can be scooped (O, B, A, F, G, K and M stars, giants too), as measured on stars commanders scanned.",
    );
    expect(main.value(yes)).toBe("≈ K · scoop 99 %");
    show(row({ predictedStar: { cls: "B", right: 0.993, alive: 0.26, likely: true, scoop: 0.3 } }));
    expect(dot()!.className).toContain("boxel-scoop-dot--none-likely");
    expect(dot()!.getAttribute("title")).toMatch(/^Likely not scoopable: about 30 % /);
    show(row({ predictedStar: { cls: "B", right: 0.99, odds: [{ key: "B", share: 0.6 }], scoop: 0.73 } }));
    expect(dot()!.className).toContain("boxel-scoop-dot--fuel-likely");
    expect(dot()!.getAttribute("title")).toMatch(/^Likely scoopable: about 73 % /);
    show(row({ predictedStar: { cls: "A", right: 0.99, stage: "neutron", aged: "base", scoop: 0 } }));
    expect(dot()!.className).toContain("boxel-scoop-dot--none");
    expect(dot()!.getAttribute("title")).toMatch(/^Not scoopable: almost none /);
    // No share told: no dot; mass code a's mark keeps its words in the CSV.
    show(row({ predictedStar: { cls: "F", right: 0.94, alive: 0.8, likely: true } }));
    expect(dot()).toBeNull();
    expect(main.value(row({ predictedStar: { cls: "L/T/Y", right: 0.997, noScoop: true, scoop: 0 } }))).toBe("≈ not scoopable");
  });

  it("shows a predicted star with its mark, a likely one with a question mark, and says what it stands on", () => {
    const likely = row({ predictedStar: { cls: "F", right: 0.94, alive: 0.8, likely: true } });
    expect(show(likely)).toBe("≈ F?");
    expect(main.value(likely)).toBe("≈ F");
    const title = host.querySelector("[title]")!.getAttribute("title")!;
    expect(title).toContain("Likely from the system's address, not seen by anyone: class F if the star is still on the main sequence.");
    expect(title).toContain("F is right for about 94 % of such stars.");
    expect(title).toContain("Scan one arrival star of this boxel and the rest of it gets sharper.");
    expect(show(row({ predictedStar: { cls: "K", right: 0.964, alive: 0.99 } }))).toBe("≈ K");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("Predicted from the system's address");
  });

  it("says what the system's age has made of the star, once the age is known", () => {
    const dead = row({ predictedStar: { cls: "A", right: 0.99, stage: "neutron", aged: "base" } });
    expect(show(dead)).toBe("≈ neutron star");
    expect(main.value(dead)).toBe("≈ neutron");
    const title = host.querySelector("[title]")!.getAttribute("title")!;
    expect(title).toContain("Predicted from the system's address, not seen by anyone: a neutron star.");
    expect(title).toContain("its age follows from the ages of the systems you scanned in this boxel");
    expect(title).toContain("Right for about 99 % of such answers.");
    expect(show(row({ predictedStar: { cls: "F", right: 0.99, stage: "whiteDwarf", aged: "base" } }))).toBe("≈ white dwarf");
    expect(show(row({ predictedStar: { cls: "F", right: 0.99, stage: "giant", aged: "base" } }))).toBe("≈ giant");
    expect(show(row({ predictedStar: { cls: "B", right: 0.99, stage: "collapsed", aged: "base" } }))).toBe("≈ neutron star or black hole");
    // A young system's own dice: one in twenty holds a small star in the star's place, and that call is a likely one.
    expect(show(row({ predictedStar: { cls: "F", right: 0.89, stage: "small", aged: "dice", likely: true } }))).toBe("≈ small star?");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("Likely from the system's address, not seen by anyone: a small star in the place of the one the system was born with");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("its age is on the system's own dice");
    // A boxel that replaces its heavy stars: by its place before any scan, by his scans after.
    expect(show(row({ predictedStar: { cls: "A", right: 0.99, stage: "small", aged: "place" } }))).toBe("≈ small star");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("This close to Sol or to the galaxy's centre stars this heavy are replaced by small ones. Right for about 99 % of such answers.");
    expect(show(row({ predictedStar: { cls: "A", right: 0.97, stage: "small", aged: "kind" } }))).toBe("≈ small star");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("In this boxel stars this heavy are replaced by small ones, as your scans here show. Right for about 97 % of such answers.");
    // By the boxels round it (the shipped verdicts, his own over them).
    expect(show(row({ predictedStar: { cls: "A", right: 0.79, stage: "small", aged: "near", likely: true } }))).toBe("≈ small star?");
    expect(host.querySelector("[title]")!.getAttribute("title")).toContain("The boxels round this one replace stars this heavy by small ones, as scans there show (other commanders' or yours), and such boxels come in regions. Right for about 79 % of such answers.");
    // Still itself, and known to be: no "if it is still on the main sequence".
    expect(show(row({ predictedStar: { cls: "F", right: 0.978, alive: 0.95, aged: "dice", sharpened: "scans" } }))).toBe("≈ F");
    const itself = host.querySelector("[title]")!.getAttribute("title")!;
    expect(itself).toContain("not seen by anyone: class F. F is right for about 98 % of such stars, read with this boxel's metallicity, from an arrival star you scanned in it.");
    expect(itself).toContain("The star should still be itself: its age is on the system's own dice (right for about 95 %).");
    expect(itself).not.toContain("something else by now");
  });

  it("names the digit where it is told, and whose stars told the metallicity and the age", () => {
    const title = () => host.querySelector("[title]")!.getAttribute("title")!;
    expect(show(row({ predictedStar: { cls: "G", digit: 2, digitRight: 0.963, right: 0.996, alive: 0.98, aged: "base", agedBy: "ages", sharpened: "others" } }))).toBe("≈ G2");
    expect(title()).toContain("class G2. G is right for about 99.6 % of such stars, read with this boxel's metallicity, from ");
    expect(title()).toContain("The 2 is how hot it is within its class (0 the hottest, 9 the coolest), right for about 96 %.");
    expect(title()).toContain("its age follows from the ages of the systems commanders scanned in this boxel");
    expect(title()).not.toContain("you scanned");
    // 0 is a digit too, and a likely class keeps its mark.
    expect(show(row({ predictedStar: { cls: "F", digit: 0, digitRight: 0.91, right: 0.93, likely: true } }))).toBe("≈ F0?");
    expect(title()).toContain("Scan one arrival star of this boxel and the rest of it gets sharper.");
    // What the star has become names no digit of the one it was.
    expect(show(row({ predictedStar: { cls: "A", digit: 3, digitRight: 0.95, right: 0.97, stage: "neutron", aged: "base", agedBy: "types" } }))).toBe("≈ neutron star");
    expect(title()).toContain("its age follows from what is known of this boxel's other stars");
  });

  it("says when the age comes from the boxel's height, how many of its windows agree, and calls e's young stars T Tauri (§3x)", () => {
    const title = () => host.querySelector("[title]")!.getAttribute("title")!;
    // In the plane: every age a system can have there leaves the star itself.
    expect(show(row({ predictedStar: { cls: "F", right: 0.978, alive: 0.97, aged: "height", window: "disc", sharpened: "scans" } }))).toBe("≈ F");
    expect(title()).toContain(
      "The star should still be itself: its age is not known, but every age a system can have under 1,000 ly from the galaxy's plane gives this answer (right for about 97 %).",
    );
    // High over it: most of the old boxels' ages make it a neutron star.
    expect(show(row({ predictedStar: { cls: "A", right: 0.8613, stage: "neutron", aged: "height", window: "wide", chance: 0.87, likely: true } }))).toBe(
      "≈ neutron star?",
    );
    expect(title()).toContain(
      "The system is old enough for it: its age is not known, but 87 % of the ages a system can have 1,000 ly or more from the galaxy's plane, where the boxels are old, give this answer. Right for about 86 % of such answers.",
    );
    // One scan of the boxel narrowed its window to a few bases that do not all agree.
    show(row({ predictedStar: { cls: "A", right: 0.66, stage: "giant", aged: "base", window: "disc", chance: 0.67, likely: true } }));
    expect(title()).toContain(
      "its age follows from the ages of the systems you scanned in this boxel (67 % of the ages they leave give this answer)",
    );
    // Mass code e: the boxels round it replace such stars, by young T Tauri stars most often.
    const tts = row({ predictedStar: { cls: "B", right: 0.74, stage: "tTauri", aged: "near", likely: true } });
    expect(show(tts)).toBe("≈ T Tauri star?");
    expect(main.value(tts)).toBe("≈ tTauri");
    expect(title()).toContain(
      "The boxels round this one replace stars this heavy, as scans there show (other commanders' or yours), and such boxels come in regions; in mass code e what takes their place is a young T Tauri star, most often. Right for about 74 % of such answers.",
    );
    expect(predictedStarKeys(tts.predictedStar!)).toEqual(["TTS"]);
  });

  it("marks a mass code a star not scoopable, with no class, and says how often that holds (owner 2026-11-29)", () => {
    const sure = row({ predictedStar: { cls: "L/T/Y", right: 0.997, noScoop: true } });
    expect(show(sure)).toBe("≈ not scoopable");
    expect(main.value(sure)).toBe("≈ not scoopable");
    const title = host.querySelector("[title]")!.getAttribute("title")!;
    expect(title).toContain("Predicted from the system's address, not seen by anyone: not a star to scoop.");
    expect(title).toContain("A brown dwarf (L, T or Y) most often, now and then a T Tauri star");
    expect(title).toContain("Right for about 99.7 % of such answers.");
    expect(title).not.toContain("M dwarf");
    const likely = row({ predictedStar: { cls: "L/T/Y", right: 0.87, noScoop: true, likely: true } });
    expect(show(likely)).toBe("≈ not scoopable?");
    expect(main.value(likely)).toBe("≈ not scoopable");
    const doubt = host.querySelector("[title]")!.getAttribute("title")!;
    expect(doubt).toContain("Likely from the system's address");
    expect(doubt).toContain("Right for about 87 % of such answers. Born near the mass of an M dwarf: about one in eight is one");
  });

  it("shows a mass code h star's odds: Wolf-Rayet with its subtype and share, the window, the gaps (owner 2026-11-30)", () => {
    const title = () => host.querySelector("[title]")!.getAttribute("title")!;
    const wolf = row({
      predictedStar: {
        cls: "B",
        right: 0.608,
        stage: "wolfRayet",
        likely: true,
        odds: [
          { key: "W", share: 0.608 },
          { key: "B", share: 0.199 },
          { key: "O", share: 0.149 },
          { key: "A", share: 0.02 },
          { key: "TTS", share: 0.012 },
        ],
        sub: "WO",
        gone: 0.13,
        ageSeen: "none",
      },
    });
    expect(show(wolf)).toBe("≈ Wolf-Rayet (WO)? 61 %");
    expect(main.value(wolf)).toBe("≈ Wolf-Rayet (WO) 61 %, B 20 %, O 15 %, A 2 %, T Tauri star 1 %");
    expect(title()).toContain("Likely from the system's address, not seen by anyone.");
    expect(title()).toContain("What stars with its dice are, as measured: Wolf-Rayet (WO) 61 %, B 20 %, O 15 %, A 2 %, T Tauri star 1 %.");
    expect(title()).toContain("A Wolf-Rayet star born this heavy is a WO most often.");
    expect(title()).toContain("No known system of the boxel shows its age window");
    expect(title()).toContain("About one in 8 such numbers is no system at all");
    expect(predictedStarKeys(wolf.predictedStar!)).toEqual(["W", "B", "O"]);
    // A black hole likeliest, but a Wolf-Rayet share worth naming next to it.
    const hole = row({
      predictedStar: {
        cls: "B",
        right: 0.595,
        stage: "blackHole",
        likely: true,
        odds: [
          { key: "H", share: 0.595 },
          { key: "W", share: 0.239 },
          { key: "B", share: 0.079 },
        ],
        sub: "WC",
        ageSeen: "none",
      },
    });
    expect(show(hole)).toBe("≈ black hole? 60 % · Wolf-Rayet (WC) 24 %");
    // A dead boxel: sure, no share shown.
    expect(show(row({ predictedStar: { cls: "B", right: 0.997, stage: "blackHole", odds: [{ key: "H", share: 0.997 }], ageSeen: "dead" } }))).toBe(
      "≈ black hole",
    );
    expect(title()).toContain("The boxel's age window is an old one, as its known systems show: its heavy stars are dead");
  });

  it("names a mass code d giant's likely type and an e Herbig star's own roll", () => {
    const title = () => host.querySelector("[title]")!.getAttribute("title")!;
    const carbon = row({
      predictedStar: { cls: "F", right: 0.99, stage: "giant", aged: "base", odds: [{ key: "C", share: 0.756 }, { key: "SG", share: 0.234 }], sub: "CN" },
    });
    expect(show(carbon)).toBe("≈ carbon star (CN)? 76 %");
    expect(title()).toContain("Which giant goes by its birth mass: carbon star (CN) 76 %, giant 23 % (carbon and S-type: CN, CJ, S, MS).");
    const m = row({
      predictedStar: { cls: "F", right: 0.99, stage: "giant", aged: "base", odds: [{ key: "SG", share: 0.555 }, { key: "C", share: 0.435 }], sub: "M giant" },
    });
    expect(show(m)).toBe("≈ M giant? 56 % · carbon / S-type 44 %");
    const herbig = row({
      predictedStar: { cls: "B", right: 0.83, stage: "herbig", aged: "dice", likely: true, odds: [{ key: "AeBe", share: 0.83 }, { key: "B", share: 0.14 }] },
    });
    expect(show(herbig)).toBe("≈ Herbig Ae/Be? 83 %");
    expect(title()).toContain("a Herbig Ae/Be star, a young heavy star not yet on the main sequence (its own roll picks it)");
    expect(title()).toContain("It is born heavy enough for one, and it stays one while its system is under 100 million years old");
    expect(title()).not.toContain("old enough");
    // Picked, but for most of the ages it can have it is past that: its class first, the Herbig share beside it.
    const past = row({
      predictedStar: { cls: "B", right: 0.99, alive: 0.62, likely: true, odds: [{ key: "B", share: 0.62 }, { key: "AeBe", share: 0.33 }] },
    });
    expect(show(past)).toBe("≈ B? 62 % · Herbig Ae/Be 33 %");
    const aged = row({ predictedStar: { ...past.predictedStar!, aged: "base", chance: 0.9 } });
    expect(show(aged)).toBe("≈ B? 62 % · Herbig Ae/Be 33 %");
    expect(title()).toContain("What stars like it are: B 62 %, Herbig Ae/Be 33 %.");
  });

  it("keeps a recorded star before a prediction, and says when Spansh has no record", () => {
    const known = row({ from: "index", mainStar: "K", predictedStar: { cls: "G", right: 0.964, alive: 0.99 } });
    expect(show(known)).toBe("K");
    expect(main.value(known)).toBe("K");
    expect(show(row({ notOnSpansh: true, predictedStar: { cls: "M", right: 0.996, alive: 0.97 } }))).toBe("≈ M not on Spansh");
    expect(show(row({ notOnSpansh: true }))).toBe("not on Spansh");
    expect(show(row({}))).toBe("—");
    expect(main.value(row({}))).toBeNull();
  });
});

describe("the Main star column's sort", () => {
  it("goes in spectral order, a predicted star after the recorded ones of its class, the CSV keeping the words", () => {
    const rows = [
      row({ n: 1, mainStar: "M3 V", starClasses: ["M"] }),
      row({ n: 2, predictedStar: { cls: "K", right: 0.97 } }),
      row({ n: 3, mainStar: "K5 V", starClasses: ["K"] }),
      row({ n: 4, mainStar: "K0 V", starClasses: ["K"] }),
      row({ n: 5, predictedStar: { cls: "K", right: 0.9, likely: true } }),
      row({ n: 6, predictedStar: { cls: "B", right: 0.95, stage: "neutron" } }),
      row({ n: 7, mainStar: "F8 V", starClasses: ["F"] }),
      row({ n: 8, predictedStar: { cls: "A", right: 0.9, stage: "small" } }),
      row({ n: 9 }),
    ];
    const key = main.sortValue!;
    const at = (r: BoxelTableRowDTO) => Number(key(r) ?? 1e9);
    const order = [...rows].sort((a, b) => at(a) - at(b)).map((r) => r.n);
    expect(order).toEqual([7, 4, 3, 2, 5, 1, 8, 6, 9]);
    expect(key(rows[8]!)).toBeNull();
    expect(main.value(rows[5]!)).toBe("≈ neutron");
  });

  it("sorts predictions with odds by their likeliest type, the surer first (Wolf-Rayet after Herbig, before carbon)", () => {
    const w = (n: number, share: number) =>
      row({ n, predictedStar: { cls: "B", right: share, stage: "wolfRayet", likely: true, odds: [{ key: "W", share }] } });
    const rows = [
      w(1, 0.49),
      row({ n: 2, predictedStar: { cls: "B", right: 0.83, stage: "herbig", likely: true, odds: [{ key: "AeBe", share: 0.83 }] } }),
      w(3, 0.63),
      row({ n: 4, mainStar: "WO", starClasses: ["W"] }),
      row({ n: 5, predictedStar: { cls: "F", right: 0.99, stage: "giant", aged: "base", odds: [{ key: "C", share: 0.756 }], sub: "CN" } }),
    ];
    const at = (r: BoxelTableRowDTO) => Number(main.sortValue!(r) ?? 1e9);
    expect([...rows].sort((a, b) => at(a) - at(b)).map((r) => r.n)).toEqual([2, 4, 3, 1, 5]);
  });

  it("sorts a not-scoopable mark with the T dwarfs, a likely one after the sure ones", () => {
    const rows = [
      row({ n: 1, mainStar: "Y2", starClasses: ["Y"] }),
      row({ n: 2, predictedStar: { cls: "L/T/Y", right: 0.87, noScoop: true, likely: true } }),
      row({ n: 3, mainStar: "T7", starClasses: ["T"] }),
      row({ n: 4, predictedStar: { cls: "L/T/Y", right: 0.997, noScoop: true } }),
      row({ n: 5, mainStar: "L4", starClasses: ["L"] }),
    ];
    const at = (r: BoxelTableRowDTO) => Number(main.sortValue!(r) ?? 1e9);
    expect([...rows].sort((a, b) => at(a) - at(b)).map((r) => r.n)).toEqual([5, 3, 4, 2, 1]);
  });
});

describe("the Biology column", () => {
  const bio = boxelColumns({
    byId: new Map(),
    orders: new Map(),
    order: new Map(),
    knownMax: new Map(),
    openRow: () => undefined,
    patch: async () => undefined,
    setCutAsk: () => undefined,
  }).find((c) => c.key === "bio")!;
  const shown = (r: BoxelTableRowDTO) => {
    act(() => root.render(<>{bio.render(r)}</>));
    return host.textContent ?? "";
  };

  it("gives a system with nothing recorded the chance such systems hold biology", () => {
    const young = row({ bio: null, bioOdds: { chance: 0.42, path: "young", third: "light", average: 0.32 }, holds: holdsWith(0.4, { average: { ...holdsWith(0.32).average }, star: "K", predicted: true, metal: true }) });
    expect(shown(young)).toBe("≈ 42 %");
    expect(bio.value(young)).toBe(0.42);
    const cell = host.querySelector("[title]")!;
    expect(cell.className).toContain("boxel-bio-likelier");
    expect(cell.getAttribute("title")).toContain(
      "Body with biology 42 % (32 %)",
    );
    expect(cell.getAttribute("title")).toContain("Told by its main star (a K star, predicted), the boxel's metallicity, its dice.");
    expect(cell.getAttribute("title")).toContain("Its dice: a young system, its star born among the lightest third of its mass code.");
    // Stratum Tectonicas is named from one system in ten on.
    expect(shown(row({ bio: null, bioOdds: { chance: 0.42, path: "young", average: 0.32 }, holds: holdsWith(0.4, { tectonicas: 0.18 }) }))).toBe("≈ 42 % Tec 18 %");
    // Less likely than the average: not marked.
    shown(row({ bio: null, bioOdds: { chance: 0.0215, path: "A", average: 0.0325 } }));
    expect(host.querySelector("[title]")!.className).not.toContain("boxel-bio-likelier");
  });

  it("keeps what is recorded before any chance", () => {
    const seen = row({
      bio: { signals: 2, seen: true, species: ["Stratum Tectonicas"] },
      bioOdds: { chance: 0.05, path: "young", average: 0.03 },
    });
    expect(shown(seen)).toBe("2 signals: Stratum Tectonicas");
    expect(bio.value(seen)).toBe(1002);
    expect(shown(row({ bio: null }))).toBe("—");
    expect(bio.value(row({ bio: null }))).toBeNull();
  });
});

describe("the Notable column", () => {
  const notable = boxelColumns({
    byId: new Map(),
    orders: new Map(),
    order: new Map(),
    knownMax: new Map(),
    openRow: () => undefined,
    patch: async () => undefined,
    setCutAsk: () => undefined,
  }).find((c) => c.key === "notable")!;
  const shown = (r: BoxelTableRowDTO) => {
    act(() => root.render(<>{notable.render(r)}</>));
    return host.textContent ?? "";
  };

  it("gives a system nobody has scanned the chance of a valuable world, marked where it is likelier", () => {
    const likely = row({ notables: [], bodies: null, holds: holdsWith(0.3, { valuable: 0.24, star: "F" }) });
    expect(shown(likely)).toBe("≈ 24 %");
    expect(notable.value(likely)).toBe(0.24);
    const cell = host.querySelector("[title]")!;
    expect(cell.className).toContain("boxel-bio-likelier");
    expect(cell.getAttribute("title")).toContain("Earth-like, water or ammonia world 24 % (10 %)");
    expect(cell.getAttribute("title")).toContain("Told by its main star (an F star), its dice.");
    shown(row({ notables: [], bodies: null, holds: holdsWith(0.3) }));
    expect(host.querySelector("[title]")!.className).not.toContain("boxel-bio-likelier");
  });

  it("says nothing of the kind once its bodies are known", () => {
    expect(shown(row({ notables: [], bodies: { scanned: null, total: 9 }, holds: holdsWith(0.3) }))).toBe("—");
    expect(shown(row({ notables: [], bodies: null }))).toBe("—");
    // What is recorded comes first.
    const found = row({ bodies: null, notables: [{ kind: "water", n: 2 }], holds: holdsWith(0.3) } as Partial<BoxelTableRowDTO>);
    expect(notable.value(found)).toBe(2);
  });
});

describe("the Distance column (owner 2026-11-30)", () => {
  const cols = boxelColumns({
    byId: new Map(),
    orders: new Map(),
    order: new Map(),
    knownMax: new Map(),
    openRow: () => undefined,
    patch: async () => undefined,
    setCutAsk: () => undefined,
  });
  const ly = cols.find((c) => c.key === "ly")!;
  const shown = (r: BoxelTableRowDTO) => {
    act(() => root.render(<>{ly.render(r)}</>));
    return host.textContent ?? "";
  };

  it("sits after Flown and shows light years from him, a predicted position marked, here for his own system", () => {
    expect(cols.map((c) => c.key).slice(0, 4)).toEqual(["n", "sys", "flown", "ly"]);
    expect(ly.numeric).toBe(true);
    expect(shown(row({ ly: 12.3 }))).toBe("12.3 ly");
    expect(shown(row({ ly: 1234.5 }))).toBe("1,235 ly");
    // Never kly: two systems of a boxel far away must still read apart.
    expect(shown(row({ ly: 27104.4 }))).toBe("27,104 ly");
    expect(shown(row({ ly: 0 }))).toBe("here");
    expect(shown(row({ ly: 87.6, lyPredicted: true }))).toBe("≈ 87.6 ly");
    expect(host.querySelector("[title]")!.getAttribute("title")).toBe("Predicted from the system's address, not seen");
    expect(shown(row({}))).toBe("—");
  });

  it("sorts by the light years, nearest first, none last; the CSV keeps the mark", () => {
    const rows = [row({ n: 1 }), row({ n: 2, ly: 40, lyPredicted: true }), row({ n: 3, ly: 7.5 }), row({ n: 4, ly: 300 })];
    const at = (r: BoxelTableRowDTO) => Number(ly.sortValue!(r) ?? 1e9);
    expect([...rows].sort((a, b) => at(a) - at(b)).map((r) => r.n)).toEqual([3, 2, 4, 1]);
    expect(rows.map((r) => ly.value(r))).toEqual([null, "≈ 40", 7.5, 300]);
  });
});
