import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { bmpBytes } from "../src/client/screenshotEncode";
import type { AppSnapshot } from "../src/shared/types";

/**
 * The main views, each loaded once against the fixture journal, screenshotted, and checked for
 * uncaught page errors. Not a pixel test: the pictures are for a human, the assertions are the
 * cheap ones that catch a broken bundle or a missing section.
 */
const OUT = "build-artifacts/webui-preview";
mkdirSync(OUT, { recursive: true });

/** The Discord invite, the same under the launcher and under every page of the app. */
const DISCORD = "https://discord.gg/qeNHMGNkre";

function watchErrors(page: import("@playwright/test").Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

/*
  The galaxy map needs data/galaxy/bio-index.bin (245 MB, built from EDAstro's export and not in the
  repository), so a fresh clone skips its tests instead of failing them (review F-F12).
*/
const HAS_GALAXY_INDEX = existsSync(path.join("data", "galaxy", "bio-index.bin"));
// Playwright requires the fixtures argument to be destructured, even when none is used.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, info) => {
  test.skip(info.title.startsWith("galaxy 3D") && !HAS_GALAXY_INDEX, "no data/galaxy/bio-index.bin on this clone");
});

test.beforeAll(async ({ request }) => {
  // Vite is up when the web server check passes; the API behind the proxy takes a moment longer.
  await expect
    .poll(async () => (await request.get("/api/state?channel=launcher")).status(), { timeout: 90_000 })
    .toBe(200);
});

/** Closes a screen: its tab's × with Tab view on (the default), Escape on a pop-up otherwise. */
async function closeScreen(page: import("@playwright/test").Page, label: string) {
  const tab = page.locator(".tab-strip__tab", { hasText: label });
  if (await tab.count()) await tab.locator(".tab-strip__close").click();
  else await page.keyboard.press("Escape");
}

test("app: the fixture body appears with its candidate species", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  // The fixture, not a live game: its system name is on screen and its one bio body is the only tab.
  await expect(page.getByText("Smoke Test", { exact: true }).first()).toBeVisible();
  await expect(page.locator(".tab")).toHaveCount(1);
  // Five candidates: rows by default from three up (owner, 2026-10-04); a row unfolds its card.
  await expect(page.locator(".srow").first()).toBeVisible();
  await page.locator(".srow-main").first().click();
  await expect(page.locator(".species-card").first()).toBeVisible();
  await page.screenshot({ path: `${OUT}/app-body.png`, fullPage: true });
  // Compact is the commander's own choice, and switches to cards.
  const compact = page.getByRole("button", { name: "Compact" });
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await compact.click();
  await expect(compact).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".srow")).toHaveCount(0);
  await compact.click();
  await expect(page.locator(".srow").first()).toBeVisible();
  expect(errors).toEqual([]);
});

/*
  "Why this chance" (owner, 2026-10-04, plan 3.3): under a card's chance, mini charts of where the
  species has been found, this body marked; fetched when opened.
*/
test("app: a candidate card opens its 'Why this chance' strip", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".srow").first()).toBeVisible({ timeout: 60_000 });
  // Rows by default on the fixture's five candidates: unfold the first card.
  await page.locator(".srow-main").first().click();
  await expect(page.locator(".species-card").first()).toBeVisible();
  const toggle = page.getByRole("button", { name: /Why this chance/ }).first();
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const card = page.locator(".species-card", { has: page.locator(".why-chance__toggle[aria-expanded='true']") });
  await expect(card.locator(".why-chance__stat").first()).toBeVisible({ timeout: 15_000 });
  await card.screenshot({ path: `${OUT}/why-chance.png` });
  await toggle.click();
  await expect(page.locator(".why-chance")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("app: the Privacy Policy and Terms open from the footer, served by the app itself", async ({ page, context }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  for (const [name, h1] of [
    ["Privacy Policy", "Privacy Policy"],
    ["Terms of Service", "Terms of Service"],
  ] as const) {
    const link = page.locator(".app-legal-footer-links a", { hasText: name });
    await expect(link).toHaveAttribute("href", /^\/legal\/(privacy|terms)\.html$/);
    const [tab] = await Promise.all([context.waitForEvent("page"), link.click()]);
    await expect(tab.locator("h1")).toHaveText(h1);
    await expect(tab.locator("link[rel=stylesheet]")).toHaveCount(1);
    await tab.close();
  }
  await expect(page.getByRole("link", { name: "Join EDEXO Discord" })).toHaveAttribute("href", DISCORD);
  // The owner's Ko-fi, last in the row.
  await expect(page.locator(".app-legal-footer-links a").last()).toHaveText("Buy me a coffee");
  await expect(page.locator(".app-legal-footer-links a").last()).toHaveAttribute("href", "https://ko-fi.com/bahuckel");
  expect(errors).toEqual([]);
});

test("launcher: renders with the live strip", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/launcher.html");
  await expect(page.getByText("Open Compare", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Join EDEXO Discord" })).toHaveAttribute("href", DISCORD);
  await expect(page.getByRole("link", { name: "Buy me a coffee" })).toHaveAttribute("href", "https://ko-fi.com/bahuckel");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/launcher.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("launcher: a screenshot is saved as it is, and once more with its details in the folder Marked", async ({ page }) => {
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-e2e-shots-"));
  const width = 688;
  const height = 288;
  const name = "HighResScreenShot_2026-12-17_00-52-07.bmp";
  writeFileSync(path.join(dir, name), bmpBytes({ width, height, data: new Uint8Array(width * height * 4).fill(90) }));
  await page.route("**/api/screenshots/shot-info*", (r) =>
    r.fulfill({ json: { ok: true, shot: { commander: "Jameson", system: "Sol", body: "Earth", lat: 12.5, lon: -45.67891, atMs: Date.UTC(2026, 11, 17, 0, 52, 7), plant: "Bacterium Tela - Green", sector: "Wregoe" } } }),
  );
  await page.addInitScript((srcDir) => {
    localStorage.setItem("edexo.launcher.wizardDone", "1");
    if (!localStorage.getItem("edexo.screenshots.v1"))
      localStorage.setItem("edexo.screenshots.v1", JSON.stringify({ format: "png", srcDir, pattern: "{system} {body}" }));
  }, dir);
  const convert = async () => {
    await page.locator("#shotsAll").check();
    await page.locator("#shotsConvert").click();
    await expect(page.locator("#shotsProgress")).toContainText("1 saved");
    return readdirSync(path.join(dir, "EDEXO")).sort();
  };
  try {
    await page.goto("/launcher.html");
    await page.locator("#btnSettings").click();
    await page.locator("#btnScreenshots").click();
    await expect(page.locator("#shotsDetailRow")).toBeHidden();
    await expect(page.locator("#shotsQualityRow")).toBeHidden(); // a PNG has none
    await page.locator(".shots-convert > summary").click();
    await expect(page.locator("#shotsList li")).toHaveCount(1);
    // One picture, until he asks for the second.
    expect(await convert()).toEqual(["Sol Earth.png"]);
    await page.locator("#shotsDetails").check();
    await expect(page.locator("#shotsDetailCoords")).toBeChecked();
    expect(await convert()).toEqual(["Marked", "Sol Earth (2).png", "Sol Earth.png"]);
    const marked = path.join(dir, "EDEXO", "Marked");
    expect(readdirSync(marked)).toEqual(["Sol Earth (2).png"]);
    const size = (f: string) => {
      const b = readFileSync(f);
      return [b.readUInt32BE(16), b.readUInt32BE(20)];
    };
    expect(size(path.join(dir, "EDEXO", "Sol Earth (2).png"))).toEqual([width, height]);
    const [w, h] = size(path.join(marked, "Sol Earth (2).png"));
    expect(w).toBe(width);
    expect(h).toBeGreaterThan(height + 40);
    copyFileSync(path.join(marked, "Sol Earth (2).png"), `${OUT}/screenshot-details.png`);
    // A folder for each sector, and the details on the picture itself: it keeps its size and is no longer the plain one.
    await page.locator("#shotsBySector").check();
    await page.locator("#shotsNoStrip").check();
    await convert();
    const own = path.join(marked, "Wregoe", "Sol Earth (3).png");
    expect(size(own)).toEqual([width, height]);
    expect(readFileSync(own).equals(readFileSync(path.join(dir, "EDEXO", "Sol Earth (3).png")))).toBe(false);
    copyFileSync(own, `${OUT}/screenshot-corners.png`);
    await page.screenshot({ path: `${OUT}/launcher-screenshots.png` });
    // Kept for the next start.
    await page.reload();
    await page.locator("#btnSettings").click();
    await page.locator("#btnScreenshots").click();
    for (const id of ["#shotsDetails", "#shotsBySector", "#shotsNoStrip"]) await expect(page.locator(id)).toBeChecked();
    await expect(page.locator("#shotsPlantRow")).toBeHidden(); // the key is the desktop app's
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(errors).toEqual([]);
});

test("launcher: a plant shot names the plant scanned last, with the key he picked", async ({ page }) => {
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-e2e-plant-"));
  const file = path.join(dir, "Screenshot_0001.bmp");
  writeFileSync(file, bmpBytes({ width: 344, height: 144, data: new Uint8Array(344 * 144 * 4).fill(90) }));
  let plant: string | null = "Bacterium Tela - Green";
  await page.route("**/api/screenshots/shot-info*", (r) =>
    r.fulfill({ json: { ok: true, shot: { commander: "Jameson", system: "Sol", body: "Earth", lat: null, lon: null, atMs: 0, plant, sector: null } } }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("edexo.launcher.wizardDone", "1");
    localStorage.setItem("edexo.screenshots.v1", JSON.stringify({ format: "png", pattern: "{orig}" }));
    const w = window as unknown as Record<string, unknown>;
    const shot = { label: "Take a screenshot", default: "", gameOnly: true, group: "Screenshots" };
    const binds = { binds: { screenshot: "" }, status: { screenshot: "off" }, groups: ["Screenshots"], actions: { screenshot: shot } };
    w.sentPrefs = [];
    w.edexoElectron = {
      setScreenshotPrefs: async (p: { gameDir: string }) => {
        (w.sentPrefs as unknown[]).push(p);
        return { ...p, plantShots: true };
      },
      onScreenshotReady: (cb: unknown) => void (w.shotReady = cb),
      trashFile: async (p: string) => ({ ok: true, trashed: (w.trashed = p) }),
      getKeybinds: async () => binds,
      pauseKeybinds: async () => binds,
      setKeybinds: async () => binds,
    };
  });
  await page.route("**/api/game-keys", (r) => r.fulfill({ json: { X: ["Throw grenade (on foot)"] } }));
  const keySent = () => page.evaluate(() => (window as unknown as { sentPrefs: { plantKey: string }[] }).sentPrefs.at(-1)!.plantKey);
  const take = (isPlant: boolean) =>
    page.evaluate(([p, on]) => (window as unknown as { shotReady: (s: unknown) => Promise<void> }).shotReady({ path: p, mtimeMs: 1, plant: on }), [file, isPlant] as const);
  try {
    await page.goto("/launcher.html");
    await page.locator("#btnSettings").click();
    await page.locator("#btnScreenshots").click();
    await expect(page.locator("#shotsDetailRow")).toBeHidden();
    expect(await keySent()).toBe("");
    await page.locator("#shotsPlant").check();
    expect(await keySent()).toBe("s25");
    await expect(page.locator("#shotsDetailRow")).toBeVisible();
    // Its key is set in Key binds, with the one that takes a shot.
    const inShots = page.locator("#shotsPlantKey");
    await inShots.click();
    await expect(page.locator("#screenshotsModal")).toBeHidden();
    await expect(page.locator("#kbRows .kb-group")).toHaveAttribute("open", "");
    // K is free in the game; X is not, and the row says what it does there.
    const said = page.locator("#kbRows .kb-status").nth(1);
    await expect(said).toContainText("Hold it while you press F10");
    await expect(said).not.toContainText("Elite's own");
    const key = page.locator("#kbRows .kb-key").nth(1);
    await expect(key).toHaveText("K");
    await key.click();
    await page.keyboard.press("F10");
    await expect(page.locator("#kbMsg")).toContainText("cannot be held");
    await page.keyboard.press("Escape");
    await expect(key).toHaveText("K");
    await key.click();
    await page.keyboard.press("x");
    await expect(key).toHaveText("X");
    expect(await keySent()).toBe("s2D");
    await expect(said).toContainText("Elite's own key binds use it too: Throw grenade (on foot).");
    await page.screenshot({ path: `${OUT}/launcher-plant-key.png` });
    const button = (name: string) => page.locator("#kbRows").getByRole("button", { name, exact: true }).nth(1);
    await button("Off").click();
    await expect(key).toHaveText("None");
    expect(await keySent()).toBe("");
    await button("Default").click();
    expect(await keySent()).toBe("s25");
    await page.locator("#kbClose").click();
    await page.locator("#btnScreenshots").click();
    await expect(inShots).toHaveText("K");
    await expect(page.locator("#shotsPlant")).toBeChecked();

    await take(false);
    await expect(page.locator("#shotsMsg")).toHaveText(/^Screenshot saved: Screenshot_0001\.png \([\d.]+ [KM]?B\)$/);
    await take(true);
    await expect(page.locator("#shotsMsg")).toContainText("and with its details in Marked: Bacterium Tela - Green");
    expect(readdirSync(path.join(dir, "EDEXO", "Marked"))).toEqual(["Sol Earth - Bacterium Tela - Green.png"]);
    plant = null;
    await take(true);
    await expect(page.locator("#shotsMsg")).toContainText("no plant scanned on this body yet");
    // Only the marked one: no plain copy, and the game's own goes; a shot with nothing to say stays as it always was.
    const plain = () => readdirSync(path.join(dir, "EDEXO")).filter((f) => f !== "Marked");
    const trashed = () => page.evaluate(() => (window as unknown as { trashed?: string }).trashed);
    const before = plain();
    plant = "Bacterium Tela - Green";
    await page.locator("#shotsOnlyMarked").check();
    await take(false);
    expect(plain()).toHaveLength(before.length + 1);
    expect(await trashed()).toBeUndefined();
    const had = readdirSync(path.join(dir, "EDEXO", "Marked")).length;
    await take(true);
    await expect(page.locator("#shotsMsg")).toContainText(/, only in Marked: Bacterium Tela - Green, the BMP is in the Recycle Bin/);
    expect(plain()).toHaveLength(before.length + 1);
    expect(readdirSync(path.join(dir, "EDEXO", "Marked"))).toHaveLength(had + 1);
    expect(await trashed()).toBe(file);
    await page.screenshot({ path: `${OUT}/launcher-plant-shot.png` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(errors).toEqual([]);
});

/*
  Per-commander profiles (1.3.1, owner 2026-10-25): two commanders in the journals, the app showing Alpha while the
  game plays Bravo. The fixture journal has one commander, so the server's answers are given two here.
*/
const TWO_COMMANDERS = {
  active: { fid: "F111", name: "Alpha" },
  game: { fid: "F222", name: "Bravo" },
  list: [
    { fid: "F222", name: "Bravo", files: 3 },
    { fid: "F111", name: "Alpha", files: 9 },
  ],
  canSwitch: false,
};

test("commanders: the launcher's dropdown lists them and says why a switch cannot happen here", async ({ page }) => {
  const errors = watchErrors(page);
  await page.route("**/api/status", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), commanders: TWO_COMMANDERS } });
  });
  // The dev server cannot start itself again: the answer a console build gives.
  await page.route("**/api/commanders/switch", (route) =>
    route.fulfill({
      status: 501,
      json: { ok: false, error: "This server cannot start itself again. Start it with EDEXO_COMMANDER=F222 to show CMDR Bravo." },
    }),
  );
  await page.goto("/launcher.html");
  const select = page.locator("#cmdrSelect");
  await expect(select).toBeVisible();
  await expect(select.locator("option")).toHaveText(["CMDR Bravo", "CMDR Alpha"]);
  await expect(select).toHaveValue("F111");
  await expect(page.locator("#cmdrNote")).toHaveText("The game is playing CMDR Bravo.");
  await select.selectOption("F222");
  await expect(page.locator("#cmdrNote")).toContainText("EDEXO_COMMANDER=F222");
  await expect(select).toHaveValue("F111");
  await expect(select).toBeEnabled();
  // The first-run card (a fresh test profile) off the picture.
  const done = page.locator("#wzDone");
  if (await done.isVisible()) await done.click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/launcher-commanders.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("commanders: one commander, no dropdown", async ({ page }) => {
  await page.goto("/launcher.html");
  await expect(page.getByText("Open Compare", { exact: true })).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page.locator("#cmdrPick")).toBeHidden();
});

test("commanders: the app says the game plays another commander, asks once, and Keep is kept", async ({ page }) => {
  const errors = watchErrors(page);
  // Compare's own channel is plain /ws.
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => {
      try {
        const j = JSON.parse(String(m)) as { type?: string; payload?: Record<string, unknown> };
        if (j.type === "state" && j.payload) j.payload.commanders = { ...TWO_COMMANDERS, canSwitch: true };
        ws.send(JSON.stringify(j));
      } catch {
        ws.send(m);
      }
    });
  });
  await page.goto("/");
  await expect(page.locator(".appbar-cmdr-other")).toContainText("Logged in as another commander");
  await expect(page.locator(".appbar-cmdr-switch")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Another commander in the game" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("This window shows CMDR Alpha. The game is playing CMDR Bravo.");
  await page.screenshot({ path: `${OUT}/commander-switch-prompt.png` });
  await dialog.getByRole("button", { name: "Keep CMDR Alpha" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.locator(".appbar-cmdr-other")).toContainText("Logged in as another commander");
  await page.waitForTimeout(1500);
  await expect(page.getByRole("dialog", { name: "Another commander in the game" })).toBeHidden();
  expect(errors).toEqual([]);
});

test("colonize: the window opens on the plan, every tab draws, and the launcher offers it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/launcher.html");
  await expect(page.getByText("Open Colonize")).toBeVisible();
  await page.goto("/?screen=colonize");
  await expect(page.getByRole("link", { name: "Buy me a coffee" })).toHaveAttribute("href", "https://ko-fi.com/bahuckel");
  // The fixture journal has no construction site: the plan says how to get one.
  await expect(page.getByRole("heading", { name: "Your sites" })).toBeVisible();
  await expect(page.getByText("none building")).toBeVisible();
  await page.screenshot({ path: `${OUT}/colonize-plan.png`, fullPage: true });
  for (const [tab, text] of [
    ["Search", "A comma means"],
    ["Sources", "Trade party"],
    ["Wing", "Who hauls what"],
  ] as const) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByText(text).first()).toBeVisible();
  }
  // Inara (C5): its commodity search, a plain link where there is no EDEXO Browser (a system browser like this one).
  await page.getByRole("tab", { name: "Sources" }).click();
  await expect(page.getByRole("link", { name: "Open Inara's commodity search" })).toHaveAttribute(
    "href",
    /^https:\/\/inara\.cz\/elite\/commodities\/\?/,
  );
  await expect(page.getByRole("link", { name: "Open Inara's commodity search" })).toHaveAttribute("target", "_blank");
  // Search reads only what is saved: a fresh profile has nothing, and says so.
  await page.getByRole("tab", { name: "Search" }).click();
  await page.getByRole("searchbox").fill("Steel");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Nothing in your journal or the saved sellers matches")).toBeVisible();
  await page.screenshot({ path: `${OUT}/colonize-search.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("colonize: Compare's shell — its app bar, and Compare's screens as tabs kept apart from Compare's", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?screen=colonize");
  await page.evaluate(() => localStorage.removeItem("edexo.colonize.tabs"));
  await page.reload();
  await expect(page.locator(".appbar-wordmark")).toContainText("Colonize");
  await expect(page.getByRole("heading", { name: "Your sites" })).toBeVisible();
  await page.getByRole("button", { name: "Open a screen in a tab" }).click();
  await expect(page.getByRole("menuitem", { name: "System map" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^Encyclopedia/ }).click();
  await expect(page.locator(".tab-strip__tab", { hasText: "Encyclopedia" })).toBeVisible();
  // Compare's Encyclopedia itself, working inside Colonize.
  await expect(page.locator(".encyclopedia-panel").getByText(/Aleoida|Bacterium|Stratum/).first()).toBeVisible({ timeout: 30_000 });
  const tabs = await page.evaluate(() => [localStorage.getItem("edexo.colonize.tabs"), localStorage.getItem("edexo.tabs")]);
  expect(JSON.parse(tabs[0] ?? "{}").tabs).toContain("encyclopedia");
  expect(JSON.parse(tabs[1] ?? "{\"tabs\":[]}").tabs ?? []).not.toContain("encyclopedia");
  await page.screenshot({ path: `${OUT}/colonize-shell-tab.png` });
  // Back home: the Colonize tab.
  await page.locator(".tab-strip__tab", { hasText: "Colonize" }).first().click();
  await expect(page.getByRole("heading", { name: "Your sites" })).toBeVisible();
  // "Find colony sites" opens the galaxy map in a tab on its finder drawer, not a new window (owner, 2026-10-23).
  const popups: string[] = [];
  page.context().on("page", (p) => popups.push(p.url()));
  await page.getByRole("link", { name: /Find colony sites/ }).first().click();
  await expect(page.locator(".tab-strip__tab", { hasText: "Galaxy" })).toBeVisible();
  await expect(page.getByTestId("g3d-finder")).toBeVisible({ timeout: 60_000 });
  expect(popups).toEqual([]);
  await page.locator(".tab-strip__tab", { hasText: "Colonize" }).first().click();
  await expect(page.getByRole("heading", { name: "Your sites" })).toBeVisible();
  // Its tray is a full row under the app bar, and the footer sits at the window's bottom (owner, 2026-10-22).
  const widths = await page.evaluate(() => [
    document.querySelector(".header-tray--app")?.getBoundingClientRect().width ?? 0,
    document.querySelector(".top > .appbar")?.getBoundingClientRect().width ?? 0,
  ]);
  expect(widths[0]).toBeGreaterThan(widths[1] - 2);
  for (const w of [1280, 1600]) {
    await page.setViewportSize({ width: w, height: 1400 });
    const gap = await page.evaluate(() => {
      const f = document.querySelector(".app-legal-footer")!.getBoundingClientRect();
      return Math.max(innerHeight, document.documentElement.scrollHeight) - (f.bottom + scrollY);
    });
    expect(gap, `footer gap at ${w}px`).toBeLessThan(40);
  }
  // Options: what applies to Colonize, none of Compare's exobiology.
  await openFromMenu(page, "Options");
  await expect(optionsPage(page, "look")).toHaveAttribute("aria-selected", "true");
  await expect(optionsPage(page, "exobiology")).toHaveCount(0);
  await expect(optionsPage(page, "developer")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("colonize: its own launcher menu, remembered apart from Compare's, and a streamer view", async ({ page, request }) => {
  const errors = watchErrors(page);
  await page.goto("/launcher.html");
  await page.evaluate(() => {
    localStorage.setItem("edexo.launcher.wizardDone", "1");
    localStorage.removeItem("edexo.launcher.colonizeOpenMode");
  });
  await page.reload();
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible().catch(() => false)) await done.click();
  // Choosing opens it (owner, 2026-10-22): the server's "open in the browser" is answered here, so no browser opens.
  const opened: string[] = [];
  await page.route("**/api/ui/open-external", async (r) => {
    opened.push(String((r.request().postDataJSON() as { view?: string }).view));
    await r.fulfill({ json: { ok: true } });
  });
  // One order in both menus: the app window (the default) first, then the browser.
  for (const menu of ["#mainUiMenu button[data-open-mode]", "#colonizeMenu button[data-colonize-mode]"]) {
    await expect(page.locator(menu).first()).toContainText("App window");
    await expect(page.locator(menu).nth(1)).toContainText("In your browser");
  }
  await expect(page.locator("#btnColonizeSub")).toContainText("in an app window");
  await page.locator("#btnColonizeMenu").click();
  await page.locator('#colonizeMenu button[data-colonize-mode="phone"]').click();
  await expect(page.locator("#btnColonizeSub")).toContainText("Phone view");
  await expect.poll(() => opened).toEqual(["colonize-phone"]);
  // Compare's choice is untouched, and the server remembers each.
  await expect(page.locator("#btnMainUiSub")).not.toContainText("Phone view");
  await expect.poll(async () => (await (await request.get("/api/launcher/open-mode?app=colonize")).json()).mode).toBe("phone");
  expect((await (await request.get("/api/launcher/open-mode")).json()).mode).not.toBe("phone");
  // Put it back for the other tests.
  await page.locator("#btnColonizeMenu").click();
  await page.locator('#colonizeMenu button[data-colonize-mode="browser"]').click();
  await expect.poll(() => opened).toEqual(["colonize-phone", "colonize"]);

  // The streamer view: the plan read-only, nothing to click, no Ko-fi.
  const stream = await page.context().newPage();
  const asked: string[] = [];
  stream.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/colonize/")) asked.push(`${r.method()} ${u.pathname}`);
  });
  await stream.goto("/?screen=colonize&view=stream");
  await expect(stream.getByRole("heading", { name: "Your sites" })).toBeVisible();
  await expect(stream.locator("html")).toHaveAttribute("data-streamer", "1");
  await expect(stream.getByText("Buy me a coffee")).toHaveCount(0);
  await expect(stream.getByText("Phone view: what the PC knows")).toHaveCount(0);
  expect(await stream.evaluate(() => getComputedStyle(document.querySelector(".cz")!).pointerEvents)).toBe("none");
  await stream.waitForTimeout(1000);
  for (const a of asked) expect(["POST /api/colonize/rpc/getSnapshot", "GET /api/colonize/ui-state"], a).toContain(a);
  await stream.close();
  expect(errors).toEqual([]);
});

test("colonize: the phone view reads only what a LAN device may, and fits a phone", async ({ page }) => {
  const errors = watchErrors(page);
  const asked: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/colonize/")) asked.push(`${r.method()} ${u.pathname}`);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?screen=colonize&phone=1");
  await expect(page.getByText("Phone view: what the PC knows")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your sites" })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await page.waitForTimeout(1500);
  // Nothing a paired phone would be refused (routes/colonizeRoutes.ts COLONIZE_LAN_READ, GET ui-state).
  expect(asked.length).toBeGreaterThan(0);
  for (const a of asked) expect(["POST /api/colonize/rpc/getSnapshot", "GET /api/colonize/ui-state"], a).toContain(a);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${OUT}/colonize-phone.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("colonize: settings live on the server, so two windows with their own storage agree", async ({ browser }) => {
  // Two contexts = two browsers' storage, like the app window and a browser tab.
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const errors = [...watchErrors(a), ...watchErrors(b)];
  // The plan's on/off button since the cards (R5b; was a checkbox).
  const spansh = (p: typeof a) => p.getByRole("button", { name: "Ask Spansh in the background" });
  const on = (x: boolean) => String(x);
  await a.goto("/?screen=colonize");
  await a.getByRole("tab", { name: "Sources" }).click();
  await expect(spansh(a)).toBeVisible();
  const before = (await spansh(a).getAttribute("aria-pressed")) === "true";
  await b.goto("/?screen=colonize");
  await b.getByRole("tab", { name: "Sources" }).click();
  await expect(spansh(b)).toHaveAttribute("aria-pressed", on(before));

  await spansh(b).click();
  await expect(spansh(b)).toHaveAttribute("aria-pressed", on(!before));
  // The other window hears it: redrawn at once when not in front, else it offers to.
  const show = a.getByRole("button", { name: "Show the changes" });
  await expect(async () => {
    if (await show.isVisible()) await show.click();
    await expect(spansh(a)).toHaveAttribute("aria-pressed", on(!before), { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  // And a window opened later starts from it.
  const c = await (await browser.newContext()).newPage();
  await c.goto("/?screen=colonize");
  await c.getByRole("tab", { name: "Sources" }).click();
  await expect(spansh(c)).toHaveAttribute("aria-pressed", on(!before));
  // Put it back for the other tests.
  await spansh(c).click();
  await expect(spansh(c)).toHaveAttribute("aria-pressed", on(before));
  // Left open they go on drawing, and every test after this one takes three times as long.
  for (const p of [a, b, c]) await p.context().close();
  expect(errors).toEqual([]);
});

test("launcher: the HUD menu warns when Elite is set to fullscreen", async ({ page }) => {
  /*
    The warning has to be *rendered*, not merely computed. An always-on-top window cannot draw over
    an exclusive fullscreen game, and this line is the only place the app ever says so — shipped
    invisible it would be worth nothing, which is the failure mode this repo keeps meeting.

    The fixture Options tree says Fullscreen; the server reads that file on every request.
  */
  const errors = watchErrors(page);
  // Past the first-run card: a dialog under another one is not shown (launcher.css).
  await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
  await page.goto("/launcher.html");
  /*
    `dispatchEvent` rather than `click`: the cockpit buttons carry a running glow animation, so
    Playwright's "stable" check never settles and a plain click waits for a keyframe that never
    comes; and `force` still hit-tests, so the event landed on whatever sits over the button and the
    modal never opened. Dispatching on the element runs the handler the commander's click runs.
  */
  await page.locator("#btnOverlayMenu").dispatchEvent("click");
  await expect(page.locator("#overlayPickModal")).toHaveClass(/on/);
  const warn = page.locator("#hudDisplayWarn");
  await expect(warn).toBeVisible();
  await expect(warn).toContainText("Borderless");
  // Shot of the panel it lives in, not the whole page.
  await warn.scrollIntoViewIfNeeded();
  await page
    .locator("#overlayPickModal .modal")
    .first()
    .screenshot({ path: `${OUT}/launcher-display-warning.png` });
  expect(errors).toEqual([]);
});

/*
  Show / Hide every HUD from the launcher (owner, 2026-09-28). A browser has no Electron, so the
  bridge is faked: the modal must read the saved state, the buttons must ask for the right one, and
  a change made elsewhere (the hotkey, the tray) must reach the buttons.
*/
test("launcher: the HUDs' Show / Hide switch follows the saved state and the hotkey", async ({ page }) => {
  const errors = watchErrors(page);
  // Past the first-run card: a dialog under another one is not shown (launcher.css).
  await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const state = {
      hidden: true,
      count: 2,
      calls: [] as unknown[],
      push: null as null | ((v: unknown) => void),
    };
    w.__hudVis = state;
    w.edexoElectron = {
      getHudLayout: async () => ({ corner: "tr", order: [], hidden: state.hidden, count: state.count }),
      setHudLayout: async () => ({}),
      toggleHudVisibility: async (o: { hidden: boolean }) => {
        state.calls.push(o);
        state.hidden = o.hidden;
        return { hidden: state.hidden };
      },
      onHudVisibility: (cb: (v: unknown) => void) => {
        state.push = cb;
      },
    };
  });
  await page.goto("/launcher.html");
  await page.locator("#btnOverlayMenu").dispatchEvent("click");
  await expect(page.locator("#overlayPickModal")).toHaveClass(/on/);
  const show = page.locator("#hudVisShow");
  const hide = page.locator("#hudVisHide");
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#hudVisSummary")).toHaveText("HUDs are hidden (2 open)");

  await show.dispatchEvent("click");
  await expect(show).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => (window as unknown as { __hudVis: { calls: unknown[] } }).__hudVis.calls),
  ).toEqual([{ hidden: false }]);

  // The hotkey pressed in game: Electron tells the launcher.
  await page.evaluate(() =>
    (window as unknown as { __hudVis: { push: (v: unknown) => void } }).__hudVis.push({
      hidden: true,
      count: 2,
    }),
  );
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await page
    .locator("#overlayPickModal .modal")
    .first()
    .screenshot({ path: `${OUT}/launcher-hud-visibility.png` });
  expect(errors).toEqual([]);
});

/*
  Linux setup card and the tray option (owner, 2026-09-28). This machine is not Linux, so the check's
  answer is faked at the network layer, and the Electron bridge in the page.
*/
test("launcher: the Linux setup card lists what is missing, and the tray option greys out", async ({
  page,
}) => {
  const errors = watchErrors(page);
  let items = [
    {
      id: "compositor",
      severity: "warning",
      title: "No compositor running",
      detail: "Without a compositor the HUD cannot be see-through.",
      packages: ["picom"],
      command: "sudo pacman -S --needed picom",
      then: "Start it with `picom -b`.",
    },
    {
      id: "xwayland",
      severity: "blocker",
      title: "XWayland is not available",
      detail: "The HUDs cannot be positioned or kept on top.",
      packages: ["xorg-xwayland"],
      command: "sudo pacman -S --needed xorg-xwayland",
    },
  ];
  await page.route("**/api/system/linux-check", (route) =>
    route.fulfill({
      json: {
        applicable: true,
        distro: { id: "cachyos", name: "CachyOS", version: null, family: "arch" },
        session: "wayland",
        desktop: "Hyprland",
        items,
      },
    }),
  );
  await page.addInitScript(() => {
    // Past the first-run card, which would otherwise come first and hold this one back.
    localStorage.setItem("edexo.launcher.wizardDone", "1");
    (window as unknown as Record<string, unknown>).edexoElectron = {
      getTrayPref: async () => ({
        enabled: true,
        available: false,
        reason: "Your desktop shows no tray icons (GNOME needs the AppIndicator extension).",
      }),
      setTrayPref: async () => ({ enabled: true, available: false }),
      getHotkeyStatus: async () => ({ shortcut: "Control+Alt+H", registered: false }),
    };
  });
  await page.goto("/launcher.html");
  const modal = page.locator("#linuxSetupModal");
  await expect(modal).toHaveClass(/on/);
  await expect(page.locator("#linuxSetupIntro")).toContainText("CachyOS · wayland · Hyprland — 3 things");
  await expect(page.locator("#linuxSetupList li")).toHaveCount(3);
  await expect(page.locator("#linuxSetupList li.blocker code")).toHaveText(
    "sudo pacman -S --needed xorg-xwayland",
  );
  await expect(page.locator("#linuxSetupList li").nth(2)).toContainText("Control+Alt+H is taken");

  await page.locator("#linuxSetupList").screenshot({ path: `${OUT}/launcher-linux-setup.png` });

  // Closed: remembered for this set of problems...
  await page.locator("#linuxSetupClose").dispatchEvent("click");
  await expect(modal).not.toHaveClass(/on/);

  // The tray option is in Settings.
  await page.locator("#btnSettings").dispatchEvent("click");
  const tray = page.locator("#trayPrefRow");
  await expect(tray).toBeVisible();
  await expect(page.locator("#trayPref")).toBeDisabled();
  await expect(tray).toHaveAttribute("title", /AppIndicator/);
  await page.locator("#settingsClose").dispatchEvent("click");

  await page.reload();
  await page.waitForTimeout(800);
  await expect(modal).not.toHaveClass(/on/);
  // ...and shown again when a new one appears.
  items = [...items, { ...items[0]!, id: "tray", title: "GNOME has no tray", command: "x" }];
  await page.reload();
  await expect(modal).toHaveClass(/on/);
  expect(errors).toEqual([]);
});

/*
  A Proton journal path is one unbroken word far wider than the launcher. On the first Linux run
  (Ubuntu, 2026-09-28) it pushed the first-run card sideways and gave the window a scrollbar.
*/
test("launcher: a long Proton journal path wraps inside the first-run card", async ({ page }) => {
  const errors = watchErrors(page);
  const longDir =
    "/home/commander/.local/share/Steam/steamapps/compatdata/359320/pfx/drive_c/users/steamuser/Saved Games/Frontier Developments/Elite Dangerous";
  await page.setViewportSize({ width: 548, height: 768 });
  await page.goto("/launcher.html");
  await expect(page.locator("#wizardModal")).toHaveClass(/on/);
  // The state arrives over the socket; the card is what is under test, so the path goes straight in.
  await expect(page.locator("#wzJournalDir")).not.toBeEmpty();
  await page.locator("#wzJournalDir").evaluate((el, d) => (el.textContent = d), longDir);
  const overflow = await page.evaluate(() =>
    [document.scrollingElement!, document.getElementById("wizardModal")!, ...document.querySelectorAll("#wizardModal .modal")]
      .map((el) => el.scrollWidth - el.clientWidth)
      .filter((d) => d > 0),
  );
  expect(overflow).toEqual([]);
  await page.locator("#wizardModal .modal").first().screenshot({ path: `${OUT}/launcher-wizard-long-path.png` });
  expect(errors).toEqual([]);
});

test("hud: the merged overlay shows every section", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto("/hud-overlay.html?s=jump,fss,candidates,distance,datavalue");
  await expect(page.locator(".hud-section")).toHaveCount(5);
  await expect(page.locator('[data-section="fss"] [data-f="status"]')).not.toHaveText("Standby", {
    timeout: 30_000,
  });
  await page.screenshot({ path: `${OUT}/hud-merged.png`, fullPage: true });
  expect(errors).toEqual([]);
});

/* With only the launcher running the HUD's list stayed empty until Compare was opened (src/server/bodyFocus.ts). */
test("hud: the candidates have a body with no Compare page open to choose one", async ({ page, request }) => {
  await page.goto("/hud-overlay.html?s=candidates");
  const list = page.locator('[data-section="candidates"]');
  await expect(list).toContainText("Bacterium", { timeout: 30_000 });
  // Nothing open any more, as after a jump: the server opens the body itself.
  const nothing = await request.post("/api/ui/selected-body", { data: { bodyKey: null } });
  expect(nothing.ok()).toBe(true);
  const { uiSelectedBodyKey, bodies } = (await (await request.get("/api/state")).json()) as AppSnapshot;
  expect(uiSelectedBodyKey).toBe(bodies[0]!.state.key);
  await page.reload();
  await expect(list).toContainText("Bacterium");
});

/* Over a slow link the page said "no body open" before it had the first state: the HUD jumped off the one he had picked. */
test("compare: a page still loading leaves the body open on the HUD as it is", async ({ page, request }) => {
  const state = async () => (await (await request.get("/api/state")).json()) as AppSnapshot;
  const picked = (await state()).bodies.at(-1)!.state.key;
  expect((await request.post("/api/ui/selected-body", { data: { bodyKey: picked } })).ok()).toBe(true);
  const said: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/ui/selected-body")) said.push((r.postDataJSON() as { bodyKey: unknown }).bodyKey);
  });
  await page.route("**/api/state*", async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
  await page.routeWebSocket(/\/ws/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => void setTimeout(() => ws.send(m), 1_500));
  });
  await page.goto("/");
  await expect(page.locator(".body-tab.active, [role=tab][aria-selected=true]").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400);
  expect(said).not.toContain(null);
  expect((await state()).uiSelectedBodyKey).toBe(picked);
});

/*
  The cockpit HUD's radar: the game's DLL turns the sweep, so the page has to say where the radar is, tilted or not, and
  leaves its own out (src/client/hud/cockpitSweep.ts).
*/
test("hud: the cockpit's page says where its radar is for the game to turn the sweep", async ({ page }) => {
  await page.setViewportSize({ width: 404, height: 700 });
  await page.goto("/hud-overlay.html?s=jump,distance&cockpit=1");
  type Cockpit = { __edexoCockpitLook: (o: unknown) => void; HUD: { render: (d: unknown) => void } };
  const look = (o: unknown) => page.evaluate((v) => (window as unknown as Cockpit).__edexoCockpitLook(v), o);
  const onSurface = (on: boolean) =>
    page.evaluate((v) => {
      const marks = [{ kind: "ship", northM: 120, eastM: 40, distanceM: 130, label: "Ship" }];
      (window as unknown as Cockpit).HUD.render({
        exoOrganicOverlay: null,
        exoMinimap: v ? { radiusM: 500, headingDeg: 10, minSampleDistanceM: 150, near: false, marks } : null,
      });
    }, on);
  const said = () => page.evaluate(() => document.documentElement.dataset.sweep ?? null);
  const own = page.locator(".minimap-sweep");
  await expect(page.locator(".trk")).toHaveCount(1);
  await onSurface(true);
  // Without a DLL that turns it, the page's own turns, and nothing is said.
  await look({ sweep: false });
  await expect(own).toBeVisible();
  expect(await said()).toBeNull();
  const flat = { hudType: "elite", tiltMode: "turn", tilt: 0, slant: 0 };
  for (const angle of [flat, { ...flat, tilt: -25 }, { ...flat, tiltMode: "slant", slant: -10 }]) {
    await look({ sweep: true, ...angle });
    await expect(own).toBeHidden();
    // Marks put on the radar by hand are where the page says its places are.
    const off = () =>
      page.evaluate(() => {
        const sweep = JSON.parse(document.documentElement.dataset.sweep ?? "null") as { to: number[] } | null;
        if (!sweep) return 9;
        const svg = document.querySelector<SVGSVGElement>(".trk__radar")!;
        return Math.max(
          ...[[0, 0], [60, -30], [-70, 55], [0, 100]].map(([x, y]) => {
            const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
            for (const [k, v] of Object.entries({ cx: x, cy: y, r: 0.01 })) dot.setAttribute(k, String(v));
            svg.append(dot);
            const b = dot.getBoundingClientRect();
            dot.remove();
            const at = [(b.left + b.width / 2) / innerWidth, (b.top + b.height / 2) / innerWidth, 1];
            const [px, py, pw] = [0, 3, 6].map((r) => at.reduce((n, v, i) => n + v * sweep.to[r + i]!, 0)) as [number, number, number];
            return Math.hypot(px / pw - x! / 100, py / pw - y! / 100);
          }),
        );
      });
    // Turned, one side of it is farther away; slanted, across is not across any more. The panel swings there.
    await expect
      .poll(async () => {
        const { to } = JSON.parse((await said()) ?? '{"to":[]}') as { to: number[] };
        return [Math.abs(to[6]!) > 0.1, Math.abs(to[3]!) > 0.1];
      })
      .toEqual([angle.tilt !== 0, angle.slant !== 0]);
    await expect.poll(off).toBeLessThan(0.005);
  }
  expect(JSON.parse((await said())!)).toMatchObject({ turn: 4, colour: [expect.any(Number), expect.any(Number), expect.any(Number)] });
  expect(JSON.parse((await said())!).alpha).toBeCloseTo(0.224, 3);
  // Folded, there is none; open again, not before the radar is all there.
  await onSurface(false);
  await expect.poll(said).toBeNull();
  await onSurface(true);
  await expect.poll(said).not.toBeNull();
  expect(await page.evaluate(() => document.querySelector(".trk")!.getAnimations().length)).toBe(0);
});

/*
  The cockpit HUD is seen at a third to a half of the size it is drawn at: its own heavier letters, and no text so small
  that it disappears there (public/hud.css, html.cockpit). The HUD windows and the phone keep theirs.
*/
test("hud: the cockpit's copy has heavier letters and no tiny ones", async ({ page }) => {
  const errors = watchErrors(page);
  const look = async (query: string) => {
    await page.goto(`/hud-overlay.html?s=jump,fss,candidates,notable,notices,datavalue${query}`);
    await expect(page.locator('[data-section="fss"] [data-f="status"]')).not.toHaveText("Standby", { timeout: 30_000 });
    return page.evaluate(async () => {
      const size = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
      const seen = [...document.querySelectorAll(".shell *")].filter(
        (e) => !e.closest("svg") && e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue?.trim()),
      );
      await document.fonts.ready;
      return {
        font: getComputedStyle(document.body).fontFamily.split(",")[0].replace(/"/g, ""),
        loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")),
        smallest: Math.min(...seen.map(size)) / size(document.documentElement),
      };
    });
  };
  const cockpit = await look("&cockpit=1");
  expect(cockpit.font).toBe("EDEXO Cockpit");
  expect(cockpit.loaded).toContain("EDEXO Cockpit");
  expect(cockpit.smallest).toBeGreaterThan(0.65);
  const overlay = await look("");
  expect(overlay.font).toBe("EDEXO");
  expect(overlay.loaded).not.toContain("EDEXO Cockpit");
  expect(errors).toEqual([]);
});

test("hud: the Colonize section starts Colonize and says when nothing is being built", async ({ page }) => {
  const errors = watchErrors(page);
  const started = page.waitForRequest((r) => r.url().includes("/api/colonize/rpc/getSnapshot") && r.method() === "POST");
  await page.goto("/colonize-overlay.html");
  await started;
  // The fixture journal has no construction site.
  await expect(page.locator('[data-section="colonize"] [data-f="none"]')).toContainText("No site being built");
  expect(errors).toEqual([]);
});

/*
  The Colonize HUD with a site (owner, 2026-10-22): the next stop's buys with bars that fill as the cargo comes aboard,
  the site's materials with bars, finished lines gone (or last and green with the option), nothing wider than the HUD.
  The fixture journal has no construction site, so the state is mocked: the first poll and the socket's frame.
*/
test("hud: Colonize draws the next stop and the site with bars, finished lines off the HUD", async ({ page }) => {
  const errors = watchErrors(page);
  const colonizeHud = {
    sites: [
      { marketId: "1", label: "Kraepelin City", system: "Synuefue KI-E b4-9", pct: 52, leftTons: 8280, docked: false },
      { marketId: "2", label: "Bharadwaj Beacon", system: "Synuefue KI-E b4-9", pct: 8, leftTons: 3700, docked: false },
    ],
    moreSites: 0,
    deliver: null,
    next: {
      trip: 2,
      trips: 9,
      kind: "buy",
      station: "Hammond Hub",
      system: "Lyaisai UF-E d12-16",
      distanceLy: 14.2,
      fromShipLy: 33.6,
      here: false,
      buys: [
        { commodityId: "steel", label: "Steel", tons: 40, have: 40, done: true },
        { commodityId: "titanium", label: "Titanium", tons: 40, have: 12, done: false },
      ],
      deliverTo: ["Kraepelin City"],
    },
    target: {
      marketId: "1",
      label: "Kraepelin City",
      system: "Synuefue KI-E b4-9",
      pct: 52,
      leftTons: 8280,
      needs: [
        { commodityId: "steel", label: "Steel", required: 9000, provided: 3600, aboard: 0, done: false },
        { commodityId: "titanium", label: "Titanium", required: 2400, provided: 600, aboard: 12, done: false },
        { commodityId: "aluminium", label: "Aluminium", required: 800, provided: 800, aboard: 0, done: true },
      ],
    },
    plan: "active",
    hold: { used: 52, capacity: 80 },
  };
  const payload = { port: 7119, colonizeHud };
  await page.setViewportSize({ width: 420, height: 900 });
  await page.route(/\/api\/state\?channel=hud/, (r) => r.fulfill({ json: payload }));
  await page.route(/\/api\/colonize\/rpc\/getSnapshot/, (r) => r.fulfill({ json: { ok: true, result: null } }));
  await page.routeWebSocket(/channel=hud/, (ws) => {
    ws.onMessage(() => {});
    setTimeout(() => ws.send(JSON.stringify({ type: "state", payload })), 300);
  });
  await page.goto("/colonize-overlay.html");
  const next = page.locator('[data-section="colonize"] [data-f="next"]');
  await expect(next).toContainText("Hammond Hub");
  await expect(next).toContainText("34 ly away");
  await expect(next).toContainText("12 / 40 t");
  await expect(next).not.toContainText("Steel");
  expect(await next.locator(".hud-bar__fill").first().evaluate((e) => (e as HTMLElement).style.width)).toBe("30%");
  const site = page.locator('[data-section="colonize"] [data-f="site"]');
  await expect(site).toContainText("Kraepelin City");
  await expect(site).not.toContainText("Aluminium");
  await expect(site).toContainText("1 of 3 delivered");
  expect(await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible").length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `${OUT}/hud-colonize.png`, fullPage: true });

  // "Show finished lines": the bought line and the delivered material come back, last and green.
  await page.evaluate(() => localStorage.setItem("edexoHudCzFinished", "1"));
  await page.reload();
  await expect(site).toContainText("Aluminium");
  await expect(site.locator(".row--done")).toHaveCount(1);
  await expect(next.locator(".row--done")).toContainText("Steel");
  await page.screenshot({ path: `${OUT}/hud-colonize-finished.png`, fullPage: true });
  expect(errors).toEqual([]);
});

/*
  The Ship HUD (discuss item 32): the outline with each part coloured by its health, the damaged parts worst first, the
  everyday wear summed up, nothing wider than the HUD. The fixture journal's ship is whole, so the state is mocked.
*/
test("hud: Ship draws the outline and lists the damaged parts, worst first", async ({ page }) => {
  const errors = watchErrors(page);
  const part = (slot: string, item: string, label: string, group: string, health: number) => ({ slot, item, label, group, health });
  const shipDamage = {
    ship: "mandalay",
    shipName: "Ze Zoom",
    shipIdent: "FA-01",
    hull: 0.62,
    hullAt: new Date().toISOString(),
    loadoutAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    parts: [
      part("PowerPlant", "int_powerplant_size5_class5", "Power plant 5A", "core", 0.98),
      part("FrameShiftDrive", "int_hyperdrive_size5_class5", "FSD 5A", "core", 0.71),
      part("MainEngines", "int_engine_size5_class5", "Thrusters 5A", "core", 0.44),
      part("Radar", "int_sensors_size5_class5", "Sensors 5A", "core", 0.99),
      part("MediumHardpoint1", "hpt_beamlaser_gimbal_medium", "Beam laser (M)", "hardpoint", 0.9),
      part("MediumHardpoint2", "hpt_beamlaser_gimbal_medium", "Beam laser (M)", "hardpoint", 1),
      part("TinyHardpoint1", "hpt_plasmapointdefence_turret_tiny", "Point defence", "utility", 0.97),
      part("Slot01_Size5", "int_fuelscoop_size5_class5", "Fuel scoop 5A", "optional", 0.88),
    ],
  };
  const payload = { port: 7119, shipDamage };
  await page.setViewportSize({ width: 420, height: 700 });
  await page.route(/\/api\/state\?channel=hud/, (r) => r.fulfill({ json: payload }));
  await page.routeWebSocket(/channel=hud/, (ws) => {
    ws.onMessage(() => {});
    setTimeout(() => ws.send(JSON.stringify({ type: "state", payload })), 300);
  });
  await page.goto("/ship-overlay.html");
  const sec = page.locator('[data-section="ship"]');
  await expect(sec).toContainText("Ze Zoom");
  await expect(sec).toContainText("hull 62%");
  await expect(sec.locator(".row .k")).toHaveText(["Thrusters 5A", "FSD 5A", "Fuel scoop 5A", "Beam laser (M)"]);
  await expect(sec).toContainText("3 lightly worn");
  await expect(sec.locator(".ship-part.ship--bad")).toHaveCount(1);
  await expect(sec.locator(".ship-part.ship--warn")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `${OUT}/hud-ship.png`, fullPage: true });
  expect(errors).toEqual([]);
});

/* The ship's vehicles (1.3.1): in the Rhino, it is the picture and the ship a row; a crew-flown fighter is listed. */
test("hud: Ship draws the vehicle you are in, with the ship and the other vehicles as rows", async ({ page }) => {
  const errors = watchErrors(page);
  const now = new Date().toISOString();
  const shipDamage = {
    ship: "krait_mkii",
    shipName: "Ze Zoom",
    shipIdent: "FA-01",
    hull: 0.91,
    hullAt: now,
    loadoutAt: now,
    parts: [],
    vehicles: [
      { key: "srv:mev_rhino", kind: "srv", type: "mev_rhino", name: "Rhino", state: "out", hull: 0.42, hullAt: now, pilot: "you" },
      { key: "fighter:independent_fighter", kind: "fighter", type: "independent_fighter", name: "Taipan", state: "out", hull: 0.77, hullAt: now, pilot: "crew" },
      { key: "slv:lander01", kind: "slv", type: "lander01", name: "Nomad", state: "destroyed", hull: 0, hullAt: now, pilot: null },
    ],
    inVehicle: "srv:mev_rhino",
    fighterType: "independent_fighter",
  };
  const payload = { port: 7119, shipDamage };
  await page.setViewportSize({ width: 420, height: 700 });
  await page.route(/\/api\/state\?channel=hud/, (r) => r.fulfill({ json: payload }));
  await page.routeWebSocket(/channel=hud/, (ws) => {
    ws.onMessage(() => {});
    setTimeout(() => ws.send(JSON.stringify({ type: "state", payload })), 300);
  });
  await page.goto("/ship-overlay.html");
  const sec = page.locator('[data-section="ship"]');
  await expect(sec).toContainText("Rhino");
  await expect(sec).toContainText("from Ze Zoom");
  await expect(sec).toContainText("hull 42%");
  await expect(sec.locator(".row .k")).toHaveText(["Ze Zoom", /Taipan\s*out · crew/, /Nomad\s*lost/]);
  await expect(sec.locator(".ship-veh-icon")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `${OUT}/hud-ship-vehicle.png`, fullPage: true });
  expect(errors).toEqual([]);
});

/*
  The refuel bar (2026-10-29): at a neutron route's refuel stop the jump HUD shows the tank with the green window and
  the fuel aboard; in every HUD style, in the EDEXO font, nothing cut off or wider than the HUD (owner: "make sure the
  HUD looks good in all styles and uses the new font").
*/
test("hud: a refuel stop shows the fuel bar in every HUD style, in the EDEXO font", async ({ page }) => {
  const errors = watchErrors(page);
  const neutronLive = {
    at: 12,
    total: 40,
    next: "Dryua Prou ZM-H d11-97",
    nextJumps: 1,
    nextBoosted: true,
    onStop: true,
    refuelHere: true,
    refuelHalf: false,
    scoopLs: 12,
    refuelWindow: { minT: 52, maxT: 100, tankT: 128, nowT: 21, toStop: 3 },
    superchargeHere: true,
    scoopOnWay: false,
    nextInject: null,
    replanning: false,
    done: false,
    destination: "Colonia",
  };
  let payload: Record<string, unknown> = { port: 7119, neutronLive };
  await page.setViewportSize({ width: 420, height: 520 });
  await page.route(/\/api\/state\?channel=hud/, (r) => r.fulfill({ json: payload }));
  await page.routeWebSocket(/channel=hud/, (ws) => {
    ws.onMessage(() => {});
    setTimeout(() => ws.send(JSON.stringify({ type: "state", payload })), 300);
  });
  const styles: [string, Record<string, string>][] = [
    ["original", {}],
    ["title", { edexoHudType: "title" }],
    ["elite-turn", { edexoHudType: "elite", edexoHudTiltMode: "turn" }],
    ["elite-slant", { edexoHudType: "elite", edexoHudTiltMode: "slant" }],
    ["compact", { edexoHudCompact: "1" }],
  ];
  await page.goto("/jump-overlay.html");
  for (const [name, prefs] of styles) {
    for (const nowT of [21, 70, 115]) {
      payload = { port: 7119, neutronLive: { ...neutronLive, refuelWindow: { ...neutronLive.refuelWindow, nowT } } };
      await page.evaluate((p) => {
        for (const k of ["edexoHudType", "edexoHudTiltMode", "edexoHudCompact"]) localStorage.removeItem(k);
        for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v);
      }, prefs);
      await page.reload();
      const bar = page.locator('[data-section="jump"] [data-f="refuel"]');
      await expect(bar).toContainText("Scoop to 52 t – 100 t of 128 t");
      await expect(bar).toContainText(nowT === 21 ? "31 t more" : nowT === 70 ? "enough" : "over 100 t");
      await expect(bar.locator(".jump__refuel-zone")).toBeVisible();
      expect(await bar.locator(".jump__refuel-txt").evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/^"?EDEXO/);
      expect(await page.evaluate(() => document.fonts.check('12px "EDEXO"'))).toBe(true);
      expect(
        await page.evaluate(
          () =>
            [...document.querySelectorAll('[data-section="jump"] *')].filter(
              (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible",
            ).length,
        ),
      ).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (nowT === 21) await page.screenshot({ path: `${OUT}/hud-refuel-${name}.png`, fullPage: true });
    }
  }
  // Off in the launcher: no bar.
  await page.evaluate(() => localStorage.setItem("edexoHudRefuelBar", "0"));
  await page.reload();
  await expect(page.locator('[data-section="jump"] [data-f="neutron"]')).toContainText("Scoop here");
  await expect(page.locator('[data-section="jump"] [data-f="refuel"]')).toBeHidden();
  expect(errors).toEqual([]);
});

/*
  The Filter drawer (owner, 2026-10-04): tick a genus and the systems that have it light up; the Stars
  & bodies tab narrows further, any tick inside a group, every group that has one.
*/
test("galaxy 3D: the game-style menus open and close, each with its help, and the EDAstro egg hides except from Sol", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type G = {
    stats: () => { phase: string };
    pose: (c: number[], t: number[]) => void;
    egg: () => { visible: boolean };
  };
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  for (const [tab, id] of [
    ["View", "g3d-view"],
    ["Layers", "g3d-layers"],
    ["Targets", "g3d-targets"],
  ] as const) {
    const btn = page.getByRole("button", { name: tab, exact: true });
    await btn.click();
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    const menu = page.getByTestId(id);
    await expect(menu.getByRole("button", { name: /^About / })).toBeVisible();
    await btn.click();
    await expect(menu).toHaveCount(0);
  }
  // Follow my ship is on by default and remembered.
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByTestId("g3d-view").getByLabel(/Follow my ship/)).toBeChecked();
  const egg = (c: number[], t: number[]) =>
    page.evaluate(
      ([cam, tgt]) => {
        const g = (window as unknown as { __galaxy: G }).__galaxy;
        g.pose(cam!, tgt!);
        // Drawn in software a frame can take longer than the pause: three more have to be drawn.
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        return new Promise((r) => setTimeout(r, 400))
          .then(frame)
          .then(frame)
          .then(frame)
          .then(() => g.egg().visible);
      },
      [c, t],
    );
  expect(await egg([0, 2500, 0], [0, 0, 1000])).toBe(false); // from above
  expect(await egg([0, 250, 0], [0, 0, 3000])).toBe(true); // from Sol, across the disc, at the core
  expect(await egg([0, 250, 0], [0, 0, -3000])).toBe(false); // looking away from the core
  expect(errors).toEqual([]);
});

/*
  The system finder (plan-finder-1.2.20, owner 2026-10-19): a finder file in the test profile, then the API's answer
  and the drawer — round a system typed by name, at least one Earth-like world, the colonised left out; a row shows
  the system's card.
*/
/*
  Ten minutes behind other tabs the galaxy map gives its memory back (TabSlot); its tab draws it again. It came back
  zoomed out over the core, where the commander had zoomed in (a tester, 2026-10-29): it opens where it was now.
*/
test("galaxy 3D: a galaxy tab let go behind another tab opens where it was, as it was", async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.install();
  await page.goto("/");
  type G = { stats: () => { phase: string }; lookAt: (x: number, y: number, z: number, d: number) => void };
  const ready = () =>
    expect
      .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
      .toBe("ready");
  const camera = () =>
    page.evaluate(() => (window as unknown as { __galaxy?: { camera: () => unknown } }).__galaxy?.camera() ?? null);
  await page.getByRole("button", { name: "Open a screen in a tab" }).click();
  await page.getByRole("menuitem", { name: /^Galaxy map/ }).click();
  await ready();
  // A menu open with a setting changed, and a system picked (2026-10-29: all of it was gone, not only the zoom).
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  const worth = () => page.getByRole("slider", { name: "Worth at least (million CR)", exact: true });
  await worth().fill("8");
  const find = page.getByRole("searchbox", { name: "Find" });
  await find.fill("Eol Prou IW");
  const list = page.getByTestId("g3d-find");
  await expect(list.getByRole("button").first()).toContainText("Eol Prou IW", { timeout: 15_000 });
  await list.getByRole("button").first().click();
  const panel = page.getByTestId("g3d-panel");
  await expect(panel.locator("h2")).toContainText("Eol Prou IW", { timeout: 10_000 });
  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(-1500, 0, 22500, 900));
  const before = await camera();
  await page.locator(".tab-strip__tab").first().click();
  /*
    TabSlot sets its release timer in an effect once the tab is behind. One jump of 11 minutes right after the click
    could come before that effect, leaving the timer on real time (the poll timed out once in three suite runs,
    2026-11-25), so the clock moves a minute at a time until the map has let go.
  */
  await expect
    .poll(
      async () => {
        await page.clock.fastForward("01:00");
        return page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy == null);
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await page.locator(".tab-strip__tab", { hasText: "Galaxy" }).first().click();
  await ready();
  expect(await camera()).toEqual(before);
  await expect(page.getByTestId("g3d-targets")).toBeVisible();
  await expect(worth()).toHaveValue("8");
  await expect(panel.locator("h2")).toContainText("Eol Prou IW", { timeout: 10_000 });
  await expect(find).toHaveValue("Eol Prou IW");
  await closeScreen(page, "Galaxy");
  expect(errors).toEqual([]);
});

test("galaxy 3D: a picked system's panel previews its boxel, takes it away again, and opens the System map", async ({ page, request }) => {
  const errors = watchErrors(page);
  await page.goto("/?screen=galaxy");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: { stats: () => { phase: string } } }).__galaxy?.stats().phase), {
      timeout: 60_000,
    })
    .toBe("ready");
  const pick = async () => {
    await page.getByRole("searchbox", { name: "Find" }).fill("Eol Prou IW");
    const list = page.getByTestId("g3d-find");
    await expect(list.getByRole("button").first()).toContainText("Eol Prou IW", { timeout: 15_000 });
    await list.getByRole("button").first().click();
  };
  const panel = page.getByTestId("g3d-panel");
  const boxel = page.getByTestId("g3d-boxel");
  await pick();
  await expect(panel.locator("h2")).toContainText("Eol Prou IW", { timeout: 10_000 });
  await panel.getByRole("button", { name: "Preview boxel" }).click();
  await expect(boxel).toContainText("Eol Prou IW", { timeout: 20_000 });
  await page.screenshot({ path: `${OUT}/galaxy-3d-boxel.png` });
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(boxel).toHaveCount(0);
  await pick();
  await expect(boxel).toHaveCount(0);
  try {
    await panel.getByRole("button", { name: "Open in system map" }).click();
    await expect(page.locator(".tab-strip__tab", { hasText: "System map" })).toHaveCount(1);
    await expect(page.locator(".system-map-modal, [aria-label*='System map' i]").first()).toBeVisible();
  } finally {
    // The server keeps the system it views; the tests after this one expect the commander's own.
    await request.post("/api/ui/view-system", { data: { systemAddress: null } });
  }
  expect(errors).toEqual([]);
});

test("statistics: every tab opens, the calendar shows the day played, and a day opens in quarters of an hour", async ({ page }) => {
  const errors = watchErrors(page);
  // The fixture was played for a minute, too short for figures by the hour: each session gets an hour here.
  await page.route("**/api/statistics", async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { sessions: [number, number][] };
    await route.fulfill({ response, json: { ...json, sessions: json.sessions.map(([from]) => [from, from + 3_600_000]) } });
  });
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Statistics");
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await page.getByRole("radio", { name: "All", exact: true }).click();
  await expect(page.locator(".stats-card").first()).toBeVisible();
  // By the hour played: every tab of the period keeps the choice, and it goes back.
  const perHour = page.getByRole("button", { name: "Per hour played", exact: true });
  await perHour.click();
  await expect(page.locator(".stats-card--on strong")).toHaveText(/\/h$/);
  for (const name of ["Exobiology", "Exploration", "Income"]) {
    await tab(name).click();
    await expect(perHour).toHaveAttribute("aria-pressed", "true");
  }
  await page.getByRole("button", { name: "Totals", exact: true }).click();
  for (const name of ["Predictions", "Calendar"]) await tab(name).click();
  // The calendar opens on this month; the fixture was played some months ago.
  const day = page.locator("button.stats-day");
  for (let i = 0; i < 24 && !(await day.count()); i++) await page.getByRole("button", { name: /previous month/i }).click();
  await day.first().click();
  await expect(page.locator("table.stats-heat")).toHaveCount(2);
  await page.screenshot({ path: `${OUT}/statistics-day.png` });
  expect(errors).toEqual([]);
});

test("galaxy 3D: the colonisation candidate search lists the systems round a picked one and shows a hit's card", async ({ page, request }) => {
  const errors = watchErrors(page);
  const dir = path.join(tmpdir(), "edexo-e2e-profile", "galaxy");
  const file = path.join(dir, "finder.bin");
  mkdirSync(dir, { recursive: true });
  const { writeFinder } = await import("../tests/helpers/finderFixture.js");
  const F = { populated: 1, colonised: 2, fullyScanned: 16 };
  writeFinder(file, [
    { id: 101n, name: "E2E Anchor", x: 0, y: 0, z: 0, listed: 3, u8: { planets: 2, stars: 1, flags: F.populated | F.colonised } },
    { id: 102n, name: "E2E Near ELW", x: 12, y: 1, z: -3, listed: 7, bodyCount: 7, u8: { elw: 1, planets: 6, stars: 1, landable: 3, bio: 1, flags: F.fullyScanned, mainStar: 4 }, starMask: 1 << 4 },
    { id: 103n, name: "E2E Taken ELW", x: 20, y: 0, z: 0, listed: 5, u8: { elw: 1, planets: 4, stars: 1, flags: F.populated | F.colonised } },
    { id: 104n, name: "E2E Rocky Only", x: 8, y: 0, z: 2, listed: 4, u8: { rocky: 3, planets: 3, stars: 1 } },
  ]);
  try {
    const api = await request.post("/api/galaxy/finder", {
      data: { reference: "picked", picked: "E2E Anchor", radiusLy: 50, min: { elw: 1 } },
    });
    const j = (await api.json()) as { hits: { name: string; distLy: number }[]; problem: string | null };
    expect(j.problem).toBeNull();
    expect(j.hits.map((h) => h.name)).toEqual(["E2E Near ELW"]);

    await page.setViewportSize({ width: 1400, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("edexo.filters.galaxy.finder.ref", JSON.stringify("picked"));
      localStorage.setItem("edexo.filters.galaxy.finder.radius", JSON.stringify(50));
      localStorage.setItem("edexo.filters.galaxy.finder.min", JSON.stringify({ elw: 1 }));
    });
    await page.goto("/?screen=galaxy");
    type G = { stats: () => { phase: string } };
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
      .toBe("ready");
    await page.getByRole("button", { name: "Colonisation candidate search", exact: true }).click();
    const drawer = page.getByTestId("g3d-finder");
    await drawer.getByLabel("System to search around").fill("E2E Anchor");
    const row = drawer.locator("tr.is-pickable").filter({ hasText: "E2E Near ELW" });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(drawer.locator("tr.is-pickable")).toHaveCount(1);
    await expect(drawer).toContainText("1 system match");
    await page.screenshot({ path: `${OUT}/galaxy-3d-finder.png` });
    await row.click();
    await expect(page.locator(".finder-card")).toContainText("E2E Near ELW");
    await expect(page.locator(".finder-card")).toContainText("Earth-like world");
    expect(errors).toEqual([]);
  } finally {
    try {
      rmSync(file, { force: true });
    } catch {
      /* the server still has it open (Windows); the profile is a temp folder */
    }
  }
});

/*
  Code review, 2026-10-14: a tab stays mounted behind the others with document.hidden false, and the map's
  route and own-assets polls went on there, keeping the server's map memory from ever being let go.
*/
test("galaxy 3D: behind another tab the map stops asking; back in front it reads at once", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem("edexo.tabs", JSON.stringify({ tabs: ["galaxy"], active: "galaxy" })));
  const asked: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/galaxy/route" || u.pathname === "/api/galaxy/own") asked.push(u.pathname);
  });
  await page.goto("/");
  type G = { stats: () => { phase: string } };
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  await expect.poll(() => asked.includes("/api/galaxy/own")).toBe(true);

  await page.getByRole("tab", { name: "Compare" }).click();
  // The switch has to have happened (rendered, effects run) before the jump: 54 ms after the click the map was still
  // listening on a busy machine (2026-10-17), the same on the committed code — a race in the test, not the app.
  await expect(page.getByRole("tab", { name: "Compare" })).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(300);
  asked.length = 0;
  // A jump read from the journal asks the map for the route at once, when it is in front.
  await page.evaluate(() => window.dispatchEvent(new Event("edexo-system-changed")));
  await page.waitForTimeout(1500);
  expect(asked).toEqual([]);

  await page.getByRole("tab", { name: "Galaxy map" }).click();
  await expect.poll(() => asked.includes("/api/galaxy/route") && asked.includes("/api/galaxy/own")).toBe(true);
  expect(errors).toEqual([]);
});

/* Code review, 2026-10-14: a tile that arrived after the map closed was added to the cleared engine. */
test("galaxy 3D: closing the map cancels the tiles still coming", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem("edexo.tabs", JSON.stringify({ tabs: ["galaxy"], active: "galaxy" })));
  // Tiles are held until the map has closed.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let asked = 0;
  await page.route("**/api/galaxy/tile*", async (route) => {
    asked++;
    await held;
    await route.continue().catch(() => undefined); // cancelled meanwhile
  });
  const cancelled: string[] = [];
  page.on("requestfailed", (r) => {
    if (r.url().includes("/api/galaxy/tile")) cancelled.push(r.failure()?.errorText ?? "");
  });
  await page.goto("/");
  type G = { stats: () => { phase: string }; lookAt: (x: number, y: number, z: number, d: number) => void };
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(0, 0, 0, 2500));
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Close Galaxy map" }).click();
  await expect.poll(() => cancelled.length).toBeGreaterThan(0);
  release();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test("galaxy 3D: the Filter drawer lights the systems that have what was ticked", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type G = { stats: () => { phase: string } };
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), {
      timeout: 60_000,
    })
    .toBe("ready");
  await page.getByRole("button", { name: /^Filter/ }).click();
  const drawer = page.getByTestId("g3d-filter");
  await drawer.getByLabel("Search the filters").fill("stratum");
  await drawer.getByLabel("Stratum, every species").check();
  const summary = drawer.locator(".g3d-filter__summary");
  await expect(summary).toContainText(/\d systems match/, { timeout: 30_000 });
  // Any thousands separator the locale uses (\s takes the no-break spaces too).
  const count = async () =>
    Number(((await summary.textContent()) ?? "").match(/([\d\s,.]+) systems match/)?.[1]?.replace(/\D/g, ""));
  const stratum = await count();
  expect(stratum).toBeGreaterThan(1000);
  await expect(page.getByRole("button", { name: "Filter (1)" })).toBeVisible();
  if (existsSync(path.join("data", "galaxy", "system-traits.bin.gz"))) {
    await drawer.getByRole("tab", { name: "Stars & bodies" }).click();
    await drawer.getByLabel("Search the filters").fill("neutron");
    await drawer.locator("fieldset", { hasText: "Any star in the system" }).getByLabel("Neutron star").check();
    await expect.poll(count, { timeout: 30_000 }).toBeLessThan(stratum);
    // Not none: a traits file made for another bio-index matched nothing, and "fewer than Stratum" let it pass
    // (2026-11-25).
    expect(await count()).toBeGreaterThan(0);
    await page.screenshot({ path: `${OUT}/galaxy-3d-filter.png` });
    /*
      Owner, 2026-10-04: removed the plant from its chip, ticked main star O, and the map still lit the
      plant's systems. The points the engine marks must follow the ticks, not the last answer.
    */
    /*
      Owner, 2026-10-04: the map kept lighting whatever was ticked first. The engine's match arrays
      were copied into the GPU buffers, so later filters never reached the screen. These read the
      geometry's own attributes: overview and close-up tiles.
    */
    type F = {
      filter: () => { mode: number; overviewMatched: number; tilesMatched: number };
      stats: () => { stride: number; tilesLoaded: number };
      lookAt: (x: number, y: number, z: number, d: number) => void;
    };
    const marks = () =>
      page.evaluate(() => {
        const g = (window as unknown as { __galaxy: F }).__galaxy;
        return { overview: g.filter().overviewMatched * g.stats().stride, tiles: g.filter().tilesMatched };
      });
    // Close-up tiles near Sol, loaded while the first filter is on.
    await page.evaluate(() => (window as unknown as { __galaxy: F }).__galaxy.lookAt(0, 0, 0, 2500));
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __galaxy: F }).__galaxy.stats().tilesLoaded), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await drawer.getByRole("button", { name: /^Stratum \(all\)/ }).click();
    await drawer.getByRole("button", { name: /^Neutron star/ }).click();
    await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    await expect.poll(async () => (await marks()).overview + (await marks()).tiles, { timeout: 10_000 }).toBe(0);
    // His steps: O first, then a plant, both removed, then another genus.
    await drawer.getByLabel("Search the filters").fill("blue-white");
    await drawer.locator("fieldset", { hasText: "Main star" }).getByLabel("O (Blue-White)").check();
    await expect(summary).toContainText(/\d systems match/, { timeout: 30_000 });
    const oStars = await count();
    await expect.poll(async () => (await marks()).overview, { timeout: 10_000 }).toBeGreaterThan(0);
    expect((await marks()).overview).toBeLessThanOrEqual(oStars + 16 * 16);
    const oTiles = (await marks()).tiles;
    await drawer.getByRole("button", { name: /^O \(Blue-White\)/ }).click();
    await drawer.getByRole("tab", { name: "Exobio" }).click();
    await drawer.getByLabel("Search the filters").fill("tussock");
    await drawer.getByLabel("Tussock, every species").check();
    await expect.poll(count, { timeout: 30_000 }).toBeGreaterThan(oStars);
    const tussock = await count();
    // The overview marks are the new answer's, not the first one's; the tiles changed with it.
    await expect.poll(async () => (await marks()).overview, { timeout: 10_000 }).toBeGreaterThan(oStars + 16 * 16);
    expect((await marks()).overview).toBeLessThanOrEqual(tussock + 16 * 16);
    expect((await marks()).tiles).not.toBe(oTiles);
  }
  await drawer.getByRole("button", { name: /^Clear/ }).click();
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

/*
  The NavRoute star finder (owner, 2026-10-04): the systems of the routes he plotted, by star type,
  with EDSM's answer, marked on the map. The log is written into the test's own profile first.
*/
test("galaxy 3D: NavRoute — Next is the plotted route with EDSM checks, Previous the systems you have been to", async ({ page }) => {
  const errors = watchErrors(page);
  const at = "2026-10-04T10:00:00Z";
  const sys = (address: number, name: string, starClass: string, edsm?: boolean) => ({
    address,
    name,
    starClass,
    pos: [address * 10, 0, address * 10],
    firstSeen: at,
    lastSeen: at,
    routes: 1,
    ...(edsm === undefined ? {} : { edsm, edsmAt: at }),
  });
  const plotted = [sys(1, "Sol", "G", true), sys(2, "Neut A", "N", false), sys(3, "Neut B", "N"), sys(4, "Hole C", "H", true)];
  // The fixture commander's own folder (per-commander profiles, 1.3.1).
  const cmdrDir = path.join(tmpdir(), "edexo-e2e-profile", "commanders", "F0000000");
  mkdirSync(cmdrDir, { recursive: true });
  writeFileSync(
    path.join(cmdrDir, "edexo-navroutes.json"),
    JSON.stringify({ formatVersion: 1, routes: [{ at, from: "Sol", to: "Hole C", systems: [1, 2, 3, 4] }], systems: plotted }),
  );
  // The fixture journal has no NavRoute.json: the route poll is given one.
  await page.route("**/api/galaxy/route", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    body.navRoute = plotted.map((s) => ({
      address: s.address,
      name: s.name,
      starClass: s.starClass,
      x: s.pos[0],
      y: s.pos[1],
      z: s.pos[2],
      visited: s.address === 1,
    }));
    await route.fulfill({ response: res, json: body });
  });
  /*
    The server reads its route log once per profile (navRouteLog.ts ensureLoaded), and the galaxy tests before this
    one have loaded it by now, so the file written above is not read again (it passed run alone, failed in the
    suite). The log's answer for this route is given here too, as /api/navroutes sends it.
  */
  await page.route("**/api/navroutes", (route) =>
    route.fulfill({
      json: {
        formatVersion: 1,
        routes: [{ at, from: "Sol", to: "Hole C", systems: [1, 2, 3, 4] }],
        systems: plotted,
        last: plotted.map((s) => s.address),
        checking: null,
      },
    }),
  );
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type G = { stats: () => { phase: string } };
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  await page.getByRole("button", { name: "NavRoute", exact: true }).click();
  const drawer = page.getByTestId("g3d-navroute");
  await drawer.getByRole("button", { name: "Next", exact: true }).click();
  // Previous shrank into a "‹" that brings both back.
  await expect(drawer.getByRole("button", { name: "Back to Previous and Next" })).toBeVisible();
  await expect(drawer).toContainText("4 systems on the route plotted now", { timeout: 15_000 });
  await drawer.getByRole("button", { name: /^N 2/ }).click();
  await expect(drawer.locator(".g3d-navroute__item")).toHaveCount(2);
  await drawer.getByLabel("EDSM").selectOption("missing");
  await expect(drawer.locator(".g3d-navroute__item")).toHaveCount(1);
  await expect(drawer.locator(".g3d-navroute__item")).toContainText("Neut A");
  await expect(drawer.locator(".g3d-navroute__item")).toContainText("not in EDSM");
  await drawer.getByLabel("EDSM").selectOption("unchecked");
  await expect(drawer.getByRole("button", { name: "Check EDSM (1)" })).toBeEnabled();
  await page.screenshot({ path: `${OUT}/galaxy-3d-navroute.png` });

  // Back, then Previous: your own systems by date range, no EDSM.
  await drawer.getByRole("button", { name: "Back to Previous and Next" }).click();
  await drawer.getByRole("button", { name: "Previous", exact: true }).click();
  await drawer.getByRole("button", { name: "All", exact: true }).click();
  await expect(drawer.locator(".g3d-navroute__item").first()).toContainText("Smoke Test", { timeout: 15_000 });
  await expect(drawer.getByLabel("EDSM")).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: /^Check EDSM/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

/*
  Owner, 2026-10-15: "NavRoute > Next ... does not find a system even if I copy the name from a galmap location". The map
  read the plotted route on a jump and every 30 s, so a route plotted a moment ago was not there yet. Next reads it on
  opening, and the map reads it again when the server says the route changed (R2, 2026-10-24: the events socket,
  played here by the test, since the route is mocked in the page and the server never sees it change).
*/
test("galaxy 3D: NavRoute — a route plotted while Next is open shows within seconds", async ({ page }) => {
  const errors = watchErrors(page);
  let plotted: { address: number; name: string; starClass: string; x: number; y: number; z: number; visited: boolean }[] = [];
  await page.route("**/api/galaxy/route", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    body.navRoute = plotted;
    await route.fulfill({ response: res, json: body });
  });
  let announce: (() => void) | null = null;
  await page.routeWebSocket(/channel=events/, (ws) => {
    ws.onMessage(() => {});
    announce = () => ws.send(JSON.stringify({ type: "changed", topics: ["galaxy-route"] }));
  });
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type G = { stats: () => { phase: string } };
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  await page.getByRole("button", { name: "NavRoute", exact: true }).click();
  const drawer = page.getByTestId("g3d-navroute");
  await drawer.getByRole("button", { name: "Next", exact: true }).click();
  await expect(drawer).toContainText("No route plotted");
  // Plotted in the game now; the server announces it.
  plotted = [
    { address: 11, name: "Smoke Start", starClass: "K", x: 0, y: 0, z: 0, visited: true },
    { address: 12, name: "Copied From Galmap", starClass: "N", x: 40, y: 0, z: 0, visited: false },
  ];
  await expect.poll(() => announce != null).toBe(true);
  announce!();
  await drawer.getByLabel("Filter by system name").fill("Copied From Galmap");
  await expect(drawer.locator(".g3d-navroute__item")).toContainText("Copied From Galmap", { timeout: 6_000 });
  expect(errors).toEqual([]);
});

/*
  The Laboratory's crafting view (owner, 2026-10-15: "dedicated cards for basic/standard/premium, connected to materials
  with lines, a 'backpack' icon with how many the user has and a gear icon showing how much he can craft"). The drawer is
  fed a stock built by the app's own view from a login's material list.
*/
test("engineering: the Laboratory's crafting view joins materials to recipe cards", async ({ page }) => {
  const errors = watchErrors(page);
  const { jumponiumLine, jumponiumView, newJumponium } = await import("../src/shared/jumponium");
  const st = newJumponium();
  const raw: Record<string, number> = { carbon: 40, vanadium: 12, germanium: 9, cadmium: 3, niobium: 0, arsenic: 5, yttrium: 2, polonium: 1 };
  jumponiumLine(st, {
    timestamp: "2026-10-15T10:00:00Z",
    event: "Materials",
    Raw: Object.entries(raw).map(([Name, Count]) => ({ Name, Count })),
    Manufactured: [],
    Encoded: [],
  });
  const stock = jumponiumView(st);
  await page.route("**/api/jumponium/near?*", (route) =>
    route.fulfill({ json: { bodies: [], galaxyFile: true, ownScanned: 0, stock } }),
  );
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Engineering");
  await page.getByRole("tab", { name: "Synthesis" }).click();
  const drawer = page.getByTestId("g3d-jumponium");
  await drawer.getByRole("button", { name: "Crafting", exact: true }).click();
  const cards = drawer.locator(".lab-craft__card");
  await expect(cards).toHaveCount(3);
  // Basic: C 40, V 12, Ge 9 -> 9; Standard needs Nb, held 0 -> 0; Premium needs Nb too -> 0.
  await expect(cards.nth(0)).toContainText("9");
  await expect(cards.nth(1)).toHaveClass(/is-none/);
  // A line per ingredient: 3 + 5 + 6.
  await expect(drawer.locator(".lab-craft__line")).toHaveCount(14);
  await expect(drawer.locator(".lab-craft__line.is-short")).toHaveCount(2); // niobium into Standard and Premium
  await expect(drawer.locator(".lab-craft__mat[title^=\"Niobium\"]")).toHaveClass(/is-short/);
  await expect(drawer.locator(".lab-craft__mat[title^=\"Vanadium\"]")).toContainText("12/250");
  // Hover a card: the other cards' lines dim.
  await cards.nth(0).hover();
  await expect(drawer.locator(".lab-craft__line.is-dim")).toHaveCount(11);
  await page.screenshot({ path: `${OUT}/galaxy-3d-lab-craft.png` });
  // Collection is the list as before.
  await drawer.getByRole("button", { name: "Collection", exact: true }).click();
  await expect(drawer.locator(".lab-craft")).toHaveCount(0);
  await expect(drawer.getByText("Elements")).toBeVisible();
  expect(errors).toEqual([]);
});

/*
  G2: the groups and the systems answer the mouse. A ring names its group and flies into it; a system
  under the cursor gets a card, and a click opens its panel with the name from the index.
*/
test("galaxy 3D: a group ring zooms in, a clicked system opens its panel and is marked, a bookmark stands as a pin", async ({ page, request }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type T = { x: number; y: number; ordinal?: number } | null;
  type G = {
    stats: () => { phase: string; level: number; groups: number; distanceLy: number; tilesLoaded: number; stars: string };
    targets: () => { group: T; system: T };
    lookAt: (x: number, y: number, z: number, d: number) => void;
  };
  await expect.poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 }).toBe("ready");

  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(0, 0, 8000, 30000));
  await expect.poll(() => page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.stats().groups), { timeout: 15_000 }).toBeGreaterThan(5);
  const ring = await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.targets().group);
  expect(ring).not.toBeNull();
  await page.mouse.move(ring!.x, ring!.y);
  await expect(page.locator(".g3d-tip")).toContainText(/zoom in/);
  await page.mouse.click(ring!.x, ring!.y);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.stats().distanceLy), { timeout: 10_000 })
    .toBeLessThan(12_000);

  // Colonia, close: systems are pickable.
  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(-9530, -910, 19808, 700));
  await expect.poll(() => page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.stats().tilesLoaded), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.locator(".g3d-label--system").first()).toBeVisible({ timeout: 15_000 });
  const sys = await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.targets().system);
  expect(sys).not.toBeNull();
  await page.mouse.move(sys!.x, sys!.y);
  await expect(page.locator(".g3d-tip")).toContainText("Click for details");
  await page.mouse.click(sys!.x, sys!.y);
  const panel = page.getByTestId("g3d-panel");
  await expect(panel.locator("h2")).not.toBeEmpty({ timeout: 10_000 });
  await expect(panel).toContainText("ly from Sol");
  await panel.screenshot({ path: `${OUT}/galaxy-3d-panel.png` });

  // Its name stands at its mark; out of view an arrow at the map's edge says it, and brings the camera back.
  const name = (await panel.locator("h2").textContent())!.trim();
  await expect(page.locator(".g3d-label--chosen:visible")).toHaveText(name);
  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(-4000, -910, 19808, 700));
  const edge = page.locator(".g3d-label--edge:visible");
  await expect(edge).toContainText(name);
  await edge.click();
  await expect(page.locator(".g3d-label--chosen:visible")).toHaveText(name, { timeout: 15_000 });
  await expect(edge).toHaveCount(0);

  // A bookmark set meanwhile stands on the map at once, and goes with it. Colonia's own place.
  const pin = page.locator(".g3d-label--bookmark:visible", { hasText: "A pin of mine" });
  const made = (await (
    await request.post("/api/bookmarks", { data: { system: "A pin of mine", pos: { x: -9530.5, y: -910.3, z: 19808.1 }, tags: [] } })
  ).json()) as { bookmark: { id: string } };
  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(-9530, -910, 19808, 300));
  await expect(pin).toBeVisible({ timeout: 15_000 });
  await request.delete(`/api/bookmarks/${made.bookmark.id}`);
  await expect(pin).toHaveCount(0, { timeout: 15_000 });

  if (existsSync(path.join("data", "galaxy", "system-traits.bin.gz")))
    expect((await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.stats())).stars).toBe("ready");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

/*
  G3: the commander's own systems are on the map and answer the mouse (the fixture journal has one,
  "Smoke Test", at 1200 / 60 / 4100), and the Codex mode lists regions and opens a codex dot.
*/
test("galaxy 3D: your system opens your panel; the Codex mode opens a region and a dot", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type M = { x: number; y: number; id: string } | null;
  type G = {
    stats: () => { phase: string };
    marker: (layer: string) => M;
    lookAt: (x: number, y: number, z: number, d: number) => void;
  };
  await expect.poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 }).toBe("ready");

  await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(1200, 60, 4100, 1500));
  let mine: M = null;
  await expect
    .poll(async () => (mine = await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.marker("you"))), { timeout: 15_000 })
    .not.toBeNull();
  await page.mouse.move(mine!.x, mine!.y);
  await expect(page.locator(".g3d-tip")).toContainText("Smoke Test");
  await page.mouse.click(mine!.x, mine!.y);
  const panel = page.getByTestId("g3d-panel");
  await expect(panel.locator("h2")).toContainText("Smoke Test");
  await expect(panel).toContainText("Visited");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Codex" }).click();
  const codex = page.getByTestId("g3d-codex");
  await expect(codex.locator(".g3d-row--pick").first()).toBeVisible({ timeout: 15_000 });
  await codex.getByRole("button", { name: /Inner Orion Spur/ }).click();
  // Picking a region glides the camera over it (0.7 s); a dot's screen position is only final after.
  await page.waitForTimeout(1500);
  let dot: M = null;
  await expect
    .poll(async () => (dot = await page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.marker("codex"))), { timeout: 20_000 })
    .not.toBeNull();
  await page.mouse.click(dot!.x, dot!.y);
  await expect(panel).toContainText("codex entries logged in this region");
  await page.screenshot({ path: `${OUT}/galaxy-3d-codex.png` });
  expect(errors).toEqual([]);
});

/*
  G4: what the Classic map did, in the 3D one — Find (region, sector, system), a sector ring's panel
  of its best systems, and the galaxy search with its hits on the map.
*/
test("galaxy 3D: Find, a sector's best systems, and the search on the map", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/?screen=galaxy");
  type G = {
    stats: () => { phase: string; distanceLy: number };
    targets: () => { group: { x: number; y: number } | null };
    marker: (layer: string) => { x: number; y: number; id: string } | null;
    lookAt: (x: number, y: number, z: number, d: number) => void;
  };
  const G = <R,>(f: (g: G) => R) => page.evaluate(`(${f.toString()})(window.__galaxy)`) as Promise<R>;
  await expect.poll(() => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), { timeout: 60_000 }).toBe("ready");

  // Find: a region flies out to it; a system in a named sector flies in and opens it.
  const find = page.getByRole("searchbox", { name: "Find" });
  await find.fill("Norma");
  const list = page.getByTestId("g3d-find");
  await expect(list).toContainText("Norma Expanse");
  await list.getByRole("button", { name: /Norma Expanse/ }).click();
  await expect.poll(() => G((g) => g.stats().distanceLy), { timeout: 10_000 }).toBeGreaterThan(30_000);
  await find.fill("Eol Prou IW");
  await expect(list.getByRole("button").first()).toContainText("Eol Prou IW", { timeout: 15_000 });
  await list.getByRole("button").first().click();
  const panel = page.getByTestId("g3d-panel");
  await expect(panel.locator("h2")).toContainText("Eol Prou IW", { timeout: 10_000 });
  await page.keyboard.press("Escape");

  // A sector ring: its best systems, most valuable first.
  await G((g) => g.lookAt(0, 0, 8000, 30000));
  await page.waitForTimeout(2500);
  const ring = await G((g) => g.targets().group);
  expect(ring).not.toBeNull();
  await page.mouse.click(ring!.x, ring!.y);
  await expect(panel).toContainText("Most valuable here", { timeout: 15_000 });
  await expect(panel.locator("tbody tr").first()).toBeVisible();
  await page.keyboard.press("Escape");

  // The galaxy search in its drawer: Stratum, one mark per sector on the map.
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const drawer = page.getByTestId("g3d-search");
  // The drawer's rows (owner, 2026-10-04): Genus, Species… and the Search button.
  const go = drawer.getByRole("button", { name: "Search", exact: true });
  await expect(go).toBeVisible({ timeout: 60_000 });
  await drawer.getByRole("button", { name: "Genus" }).click();
  await page.getByRole("option", { name: /Stratum/ }).first().click();
  await go.click();
  await expect(drawer).toContainText("the map shows one per sector", { timeout: 60_000 });
  await G((g) => g.lookAt(0, 0, 20000, 90000));
  await page.waitForTimeout(1500);
  const hit = await G((g) => g.marker("search"));
  expect(hit).not.toBeNull();
  await page.mouse.move(hit!.x, hit!.y);
  await expect(page.locator(".g3d-tip")).toContainText("Search result");
  await page.screenshot({ path: `${OUT}/galaxy-3d-search.png` });
  expect(errors).toEqual([]);
});

/*
  G5: the galaxy-wide value floor and Next target — the nearest system worth at least X that the
  commander has not done, flown to and opened, and Skip moving on. The fixture ship sits at
  1200 / 60 / 4100.
*/
test("galaxy 3D: worth at least X, Next target and Skip", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1700, height: 900 });
  await page.goto("/?screen=galaxy");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: { stats: () => { phase: string } } }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  // Biology targets live in their own menu since the redesign (owner, 2026-10-04).
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  const worth = page.getByRole("slider", { name: "Worth at least (million CR)", exact: true });
  await worth.fill("8"); // 50 M
  // The value sits after the track in a fixed-width span (it used to shift the slider as it changed).
  await expect(page.locator(".g3d-row", { has: worth }).locator(".g3d-slider-val")).toContainText(/^50M \(\d/);

  await page.getByRole("button", { name: "Next target" }).click();
  const banner = page.getByTestId("g3d-target");
  await expect(banner).toContainText("Next target ≥ 50M", { timeout: 60_000 });
  const first = await banner.locator("strong").innerText();
  await expect(page.getByTestId("g3d-panel").locator("h2")).toContainText(first, { timeout: 15_000 });
  await banner.getByRole("button", { name: "Skip" }).click();
  await expect(banner.locator("strong")).not.toHaveText(first, { timeout: 30_000 });
  await page.screenshot({ path: `${OUT}/galaxy-3d-next-target.png` });
  expect(errors).toEqual([]);
});

test("galaxy 3D: the plan chains the next targets, and a skipped stop leaves it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1700, height: 900 });
  await page.goto("/?screen=galaxy");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy?: { stats: () => { phase: string } } }).__galaxy?.stats().phase), { timeout: 60_000 })
    .toBe("ready");
  await page.getByRole("button", { name: "Targets", exact: true }).click();
  await page.getByRole("slider", { name: "Worth at least (million CR)", exact: true }).fill("8"); // 50 M
  await page.getByRole("button", { name: "Next target" }).click();
  const banner = page.getByTestId("g3d-target");
  await expect(banner).toContainText("Next target ≥ 50M", { timeout: 60_000 });
  const first = await banner.locator("strong").innerText();

  await banner.getByRole("button", { name: /^Plan/ }).click();
  const plan = page.getByTestId("g3d-plan");
  await expect(page.getByTestId("g3d-plan-total")).toContainText(/^5 stops · [\d,.]+ k?ly · /, { timeout: 30_000 });
  const names = plan.locator(".g3d-plan__name");
  // The target is one of the stops; the order is the shortest found (plan 5.8), not the target first.
  const before = await names.allInnerTexts();
  expect(before).toContain(first);
  expect(new Set(before).size).toBe(5);
  // Numbered on the map, and hover/click on a stop answer as a plan stop.
  await expect(page.locator(".g3d-label--plan").first()).toBeAttached();

  const skip = before.find((n) => n !== first)!;
  await plan.getByRole("button", { name: `Skip ${skip}` }).click();
  await expect.poll(() => names.allInnerTexts(), { timeout: 30_000 }).not.toContain(skip);
  await expect(names).toHaveCount(5);
  expect(await names.allInnerTexts()).toContain(first);

  // Back to start: the return leg is counted (plan 5.8).
  await plan.getByLabel("Back to start").check();
  await expect(plan.getByText(/^Back to the start: \+/)).toBeVisible({ timeout: 30_000 });
  await plan.getByLabel("Back to start").uncheck();
  await expect(plan.getByText(/^Back to the start: \+/)).toHaveCount(0, { timeout: 30_000 });

  await page.getByLabel("Stops in the plan").selectOption("8");
  await expect(names).toHaveCount(8, { timeout: 30_000 });
  await page.screenshot({ path: `${OUT}/galaxy-3d-plan.png` });

  await plan.getByRole("button", { name: "Close the plan" }).click();
  await expect(plan).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __galaxy: { marker: (l: string) => unknown } }).__galaxy.marker("plan")))
    .toBeNull();
  expect(errors).toEqual([]);
});

test("launcher: Import Spansh export lives in Settings, Exomastery, behind the feeder option", async ({ page, request }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
  try {
    await page.goto("/launcher.html");
    await page.waitForTimeout(1500); // the tiles fade in
    await page.screenshot({ path: `${OUT}/launcher-no-wizard.png`, fullPage: true });
    // Its own launcher button is gone (owner, 2026-09-29) …
    await expect(page.locator(".btn#btnImportDump")).toHaveCount(0);
    const item = page.locator("#exomasteryMenu").getByRole("button", { name: /Import Spansh export/ });
    // … and the menu item is the feeder's, hidden until Options → Developer → Data feeder.
    await page.locator("#btnSettings").click();
    await page.locator("#btnExomastery").click();
    await expect(page.locator("#exomasteryMenu")).toBeVisible();
    await expect(item).toBeHidden();
    expect((await request.post("/api/settings/feeder", { data: { value: true } })).ok()).toBe(true);
    await page.reload();
    await page.waitForTimeout(1500);
    await page.locator("#btnSettings").click();
    await page.locator("#btnExomastery").click();
    await expect(item).toBeVisible();
    await page.locator("#exomasteryMenu").screenshot({ path: `${OUT}/launcher-exomastery-menu.png` });
    await item.click();
    await expect(page.locator("#importModal")).toHaveClass(/on/);
    // One dialog in sight: Exomastery steps aside, and is back when the import closes.
    await expect(page.locator("#exomasteryMenu")).toBeHidden();
    await page.locator("#importClose").click();
    await expect(page.locator("#exomasteryMenu")).toBeVisible();
  } finally {
    await request.post("/api/settings/feeder", { data: { value: false } });
  }
  expect(errors).toEqual([]);
});

test("launcher: Settings, Game changes the game's own files, keeps the choice, and takes it out again", async ({ page, request }) => {
  const errors = watchErrors(page);
  const override = path.join(tmpdir(), "edexo-e2e-elite-options", "Graphics", "GraphicsConfigurationOverride.xml");
  const read = () => (existsSync(override) ? readFileSync(override, "utf8") : "");
  try {
    await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
    await page.goto("/launcher.html");
    const open = async () => {
      await page.locator("#btnSettings").click();
      await page.locator("#btnGame").click();
      await expect(page.locator("#gameModal")).toHaveClass(/on/);
      await expect(page.locator("#gameSky")).toBeEnabled();
    };
    await open();
    await page.selectOption("#gameSky", "most");
    await expect.poll(read).toContain("<StarInstanceCount>32000</StarInstanceCount>");
    await page.locator("#gameCopyNow").click();
    await expect(page.locator("#gameCopyMsg")).toHaveText("Copied.");
    await expect(page.locator("#gameCopies li").first()).toContainText("The same as now");
    await page.locator('#gameHudSwatches button[aria-label="Blue"]').click();
    await expect.poll(read).toContain("<GUIColour>");
    await page.locator("#gameHudHex").fill("#7a3cff");
    await expect(page.locator("#gameHudHexText")).toHaveValue("#7a3cff");
    await expect(page.locator('#gameHudSwatches button[aria-label="Your own"]')).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await (await request.get("/api/game-hud-colour")).json()).hex).toBe("#7a3cff");
    await page.locator("#gameModal .modal").screenshot({ path: `${OUT}/launcher-game.png` });
    await page.reload();
    await open();
    await expect(page.locator("#gameSky")).toHaveValue("most");
    await expect(page.locator("#gameHudHexText")).toHaveValue("#7a3cff");
    await expect(page.locator("#gameCopies li").first().locator("button")).toHaveText(["Graphics"]); // the colour came after it
    await page.selectOption("#gameSky", "off");
    await page.locator('#gameHudSwatches button[aria-label="Game\'s orange"]').click();
    await expect.poll(read).not.toMatch(/StarInstanceCount|GUIColour/);
  } finally {
    await request.post("/api/game-settings", { data: { sky: "off" } });
    await request.post("/api/game-hud-colour", { data: { hex: null } });
  }
  expect(errors).toEqual([]);
});

test("colours: Same as the game follows the game's HUD colour in the app, on a HUD and in the launcher", async ({ page, request }) => {
  const errors = watchErrors(page);
  expect(await (await request.get("/api/game-colour")).json()).toHaveProperty("hex");
  // The game's colour as this PC has it is not the test's to change: a stand-in answers.
  let hex: string | null = "#3d9cff";
  await page.route("**/api/game-colour", (r) => r.fulfill({ json: { hex } }));
  const drawn = (name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
  await page.goto("/");
  await openFromMenu(page, "Options");
  const same = page.getByRole("radio", { name: "Same as the game" });
  await same.click();
  await expect(same).toBeChecked();
  await expect.poll(() => drawn("--accent-rgb")).toBe("61, 156, 255");
  await page.screenshot({ path: `${OUT}/options-same-as-the-game.png` });
  hex = "#ffd21f";
  await expect.poll(() => drawn("--accent-rgb"), { timeout: 10_000 }).toBe("255, 210, 31");
  await page.evaluate(() => {
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "game" }));
    localStorage.setItem("edexo.launcher.wizardDone", "1");
  });
  await page.goto("/hud-overlay.html?s=fss");
  await expect.poll(() => drawn("--hud")).toBe("#ffd21f");
  hex = "#3d9cff";
  await expect.poll(() => drawn("--hud"), { timeout: 10_000 }).toBe("#3d9cff");
  await page.goto("/launcher.html");
  await page.locator("#btnSettings").click();
  await page.locator("#btnGame").click();
  await expect(page.locator('#gameHudSwatches button[aria-label="Same as EDEXO\'s HUD"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test("launcher: Backups backs up into the chosen folder and lists it for restore", async ({ page, request }) => {
  const errors = watchErrors(page);
  // Never the default (the commander's Documents): a temporary folder, set before anything runs.
  const folder = mkdtempSync(path.join(tmpdir(), "edexo-e2e-backups-"));
  try {
    await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
    // A fresh profile has no folder chosen: the tile asks for one before anything runs on its own.
    await page.goto("/launcher.html");
    await expect(page.locator("#backupSub")).toHaveText("Choose a backup folder to start automatic backups");
    await expect(page.locator("#backupSub")).toHaveClass(/backup-sub--yellow/);
    // The tile is inside Settings: its button on the main screen says so.
    await expect(page.locator("#settingsSub")).toHaveText("Choose a backup folder to start automatic backups");

    await page.locator("#btnSettings").click();
    await page.locator("#btnBackups").click();
    await expect(page.locator("#backupModal")).toHaveClass(/on/);
    await page.locator('[data-group="backup-more"] > summary').click(); // the keys and the count kept
    await expect(page.locator("#backupNeedsFolder")).toBeVisible();
    const status = async () => (await (await request.get("/api/backup/status")).json()) as { folderChosen: boolean; folder: string };
    // Another setting saved does not quietly confirm the suggested folder.
    await page.locator("#backupKeys").check();
    await expect.poll(async () => (await status()).folderChosen).toBe(false);
    await page.locator("#backupKeys").uncheck();
    // "Use this folder" confirms whatever the field holds — a one-drive PC can keep a same-drive folder.
    await page.locator("#backupFolder").fill(folder);
    await page.locator("#backupUseFolder").click();
    await expect.poll(async () => (await status()).folderChosen).toBe(true);
    expect((await status()).folder).toBe(folder);
    await expect(page.locator("#backupNeedsFolder")).toBeHidden();
    // Chosen, but in the temp folder beside the test's app data: the tile turns red without opening the panel.
    await expect(page.locator("#backupSub")).toHaveText(/Backups share a drive with the app's data/, { timeout: 30_000 });
    await expect(page.locator("#backupSub")).toHaveClass(/backup-sub--red/);
    await expect(page.locator("#settingsSub")).toHaveText(/^Journal folder, keys/); // asks for nothing now
    await expect(page.locator("#backupFolder")).toHaveValue(folder);
    await expect(page.locator("#backupOnLeave")).toBeChecked();
    await expect(page.locator("#backupRestartRow")).toBeHidden(); // no restore staged in a fresh profile
    // The temp folder shares a partition with the test's app data (also in the temp folder): red.
    await expect(page.locator("#backupRisk")).toHaveClass(/backup-risk--red/, { timeout: 30_000 });
    await expect(page.locator("#backupRisk")).toContainText("Same partition as the app's data");
    // the reassurance is the hover text since the shorter dialog (55101fb3)
    await expect(page.locator("#backupRisk")).toHaveAttribute("title", /still better than no backup/);

    await page.locator("#backupNow").click();
    await expect(page.locator("#backupState")).toContainText("Last backup", { timeout: 60_000 });
    await expect(page.locator("#backupList li")).toHaveCount(1);
    await expect(page.locator("#backupList li").first()).toContainText(/All \d+ journal files/);
    const zips = readdirSync(folder).filter((f) => f.endsWith(".zip"));
    expect(zips).toHaveLength(1);
    expect(zips[0]).toMatch(/^EDExoCompare-backup-.+-\d{4}-\d{2}-\d{2}_\d{4}\.zip$/);

    // A setting saved from the panel reaches the server.
    await page.locator("#backupKeep").fill("4");
    await page.locator("#backupKeep").dispatchEvent("change");
    await expect.poll(async () => (await (await request.get("/api/backup/status")).json()).settings.keep).toBe(4);
    await page.locator("#backupModal .modal").first().screenshot({ path: `${OUT}/launcher-backups.png` });

    // Journals restored into another folder, through the panel.
    const target = path.join(folder, "restored");
    // the list sits in the "Older backups" fold since the shorter dialog (55101fb3)
    await page.locator("#backupOlder summary").click();
    page.once("dialog", (d) => void d.accept(target));
    await page.locator("#backupList li").first().getByRole("button", { name: "Journals" }).click();
    await expect(page.locator("#backupMsg")).toContainText("journal files written", { timeout: 30_000 });
    expect(readdirSync(target).some((f) => /^Journal\..+\.log$/.test(f))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await request.post("/api/backup/settings", { data: { folder: null, keep: 10 } });
    if (existsSync(folder)) rmSync(folder, { recursive: true, force: true });
  }
});

test("launcher: a save's late answer does not put the suggested folder back over a typed one", async ({ page, request }) => {
  // 2026-10-12: the Backups test above failed now and then. Each save writes the saved settings back
  // into the fields when its answer comes; one that came after a folder was typed put the suggested
  // folder (the commander's Documents) back, and "Use this folder" confirmed that. Held here on purpose.
  const errors = watchErrors(page);
  const folder = mkdtempSync(path.join(tmpdir(), "edexo-e2e-backups-"));
  try {
    await page.addInitScript(() => localStorage.setItem("edexo.launcher.wizardDone", "1"));
    await page.goto("/launcher.html");
    await page.locator("#btnSettings").click();
    await page.locator("#btnBackups").click();
    await expect(page.locator("#backupModal")).toHaveClass(/on/);
    await page.locator('[data-group="backup-more"] > summary').click(); // the keys and the count kept
    await page.locator("#backupKeys").check();
    await page.waitForTimeout(500);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    await page.route("**/api/backup/status", async (route) => {
      if (!held) {
        held = true;
        await gate;
      }
      await route.continue();
    });
    await page.locator("#backupKeys").uncheck();
    await expect.poll(() => held).toBe(true);
    await page.locator("#backupFolder").fill(folder);
    release();
    await page.waitForTimeout(500);
    await expect(page.locator("#backupFolder")).toHaveValue(folder);
    await page.locator("#backupUseFolder").click();
    const status = async () => (await (await request.get("/api/backup/status")).json()) as { folderChosen: boolean; folder: string };
    await expect.poll(async () => (await status()).folderChosen).toBe(true);
    expect((await status()).folder).toBe(folder);
    expect(errors).toEqual([]);
  } finally {
    // No folder chosen again, as the profile started (the test above starts from that).
    await request.post("/api/backup/settings", { data: { folder: null, keep: 10 } });
    if (existsSync(folder)) rmSync(folder, { recursive: true, force: true });
  }
});

test("phone hud: chips and the portrait layout", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/hud-overlay.html?phone=1");
  await expect(page.locator(".phone-chip:not(.phone-chip--fs)")).toHaveCount(12); // one per section: Colonize the 9th (1.3.0), Ship the 10th, Carrier the 11th, Exo bodies the 12th
  await expect(page.locator(".phone-chip--fs")).toHaveCount(1);
  await expect(page.locator("body")).toHaveClass(/phone/);
  await page.screenshot({ path: `${OUT}/hud-phone.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("triage: the second screen lists the body", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?screen=triage");
  await expect(page.locator(".second-screen")).toBeVisible();
  await expect(page.locator(".ss-row").first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${OUT}/triage.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("session log: opens from the cockpit menu and offers the copy", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  // Below 1700 px the cockpit buttons live behind the menu, as menu items.
  await openFromMenu(page, "Session log");
  await expect(page.locator(".modal-panel--session")).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Copy|Copied)$/ })).toBeVisible();
  await page.waitForTimeout(500); // the modal fades in
  await page.screenshot({ path: `${OUT}/session-log.png` });
  expect(errors).toEqual([]);
});

/* ---- added 2026-10-02 (review F-6.5): the screens and today's features without e2e cover ---- */

/** A screen from the cockpit menu: a button on a wide bar, a menu item behind "Menu" below 1,700 px. */
async function openFromMenu(page: import("@playwright/test").Page, name: string) {
  const btn = page.getByRole("button", { name, exact: true });
  if (await btn.isVisible()) return btn.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/** A page of Options, by its key (src/client/options/sections.ts). */
const optionsPage = (page: Page, key: string) => page.locator(`[data-options-tab="${key}"]`);

test("options: every page opens in a window that keeps its size, wide and on a phone", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  for (const [w, h] of [[1600, 1000], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await openFromMenu(page, "Options");
    await expect(page.locator("[data-options-tab]")).toHaveCount(7);
    const keys = await page.locator("[data-options-tab]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.optionsTab!));
    expect(keys).toEqual(["look", "notices", "exobiology", "online", "phone", "journals", "developer"]);
    const sizes = new Set<string>();
    for (const key of keys) {
      await optionsPage(page, key).click();
      await expect(page.locator(".opt-page h4").first()).toBeVisible();
      const m = await page.evaluate(() => {
        // Its laid-out size: the opening movement scales what is drawn.
        const box = document.querySelector<HTMLElement>(".options-modal")!;
        const pane = document.querySelector(".opt-page")!;
        return { box: `${box.offsetWidth}x${box.offsetHeight}`, over: pane.scrollWidth - pane.clientWidth };
      });
      sizes.add(m.box);
      expect(m.over, `${key} spills sideways at ${w}px`).toBeLessThanOrEqual(0);
    }
    expect([...sizes]).toHaveLength(1);
    await page.getByRole("button", { name: "Close" }).first().click();
  }
  // The bell's own line leads to its page.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole("button", { name: /^Notices/ }).first().click();
  await page.getByRole("button", { name: "Options → Notices" }).click();
  await expect(optionsPage(page, "notices")).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("options: Journals and install has the install's facts and Copy diagnostics", async ({
  page,
  context,
}) => {
  const errors = watchErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Options");
  await optionsPage(page, "journals").click();
  await expect(page.getByTestId("options-install")).toBeVisible();
  await page.getByRole("button", { name: "Copy diagnostics" }).click();
  const box = page.locator(".options-diagnostics-text");
  await expect(box).toBeVisible();
  const text = await box.inputValue();
  expect(text).toContain("EDEXO");
  expect(text).toContain("Journals:");
  // Nothing of the commander's: no LAN key, no home folder.
  expect(text).not.toMatch(/[?&]k=[^…]/);
  await page.screenshot({ path: `${OUT}/options-about.png` });
  expect(errors).toEqual([]);
});

test("header picture: the ground is drawn, wears the scheme's colours when asked, and Off takes it away", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  /** The colour of a piece of the ground's lower edge, or null until its picture is there. */
  const ground = () =>
    page.locator(".header-art canvas").nth(1).evaluate((el) => {
      const cv = el as HTMLCanvasElement;
      const { data } = cv.getContext("2d")!.getImageData(Math.round(cv.width * 0.6), cv.height - 8, 40, 4);
      const sum = [0, 0, 0, 0];
      data.forEach((v, i) => (sum[i % 4]! += v));
      return sum[3]! < 255 * (data.length / 4) ? null : sum.slice(0, 3).map((v) => Math.round((v * 4) / data.length)).join(",");
    });
  await expect(page.locator(".header-art canvas")).toHaveCount(2);
  await expect.poll(ground).not.toBeNull();
  const real = await ground();
  // A right-click on it saves the landscape alone, the stamp under it; in a window of half the screen too.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 960, height: size.height });
  const saved = page.waitForEvent("download");
  await page.locator("header.top").click({ button: "right", position: { x: 900, y: 120 } });
  await page.getByRole("menuitem", { name: "Save this landscape as a PNG" }).click();
  const picture = await saved;
  expect(picture.suggestedFilename()).toMatch(/^EDEXO-(.*-)?landscape-\d{8}-\d{4}\.png$/);
  await picture.saveAs(`${OUT}/landscape.png`);
  const png = readFileSync(`${OUT}/landscape.png`);
  expect(png.readUInt32BE(16)).toBe(1920);
  expect(png.readUInt32BE(20)).toBeGreaterThan(640);
  // A blank one packs to a few kB.
  expect(png.length).toBeGreaterThan(300_000);
  // The ground is in it, not only the sky: brighter than space all along the lower edge.
  const darkest = await page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const cv = new OffscreenCanvas(img.width, img.height);
    const cx = cv.getContext("2d")!;
    cx.drawImage(img, 0, 0);
    const parts = Array.from({ length: 8 }, (_, i) => cx.getImageData(i * 240, 560, 240, 60).data);
    return Math.min(...parts.map((d) => d.reduce((sum, v, i) => (i % 4 === 3 ? sum : sum + v), 0) / ((d.length / 4) * 3)));
  }, png.toString("base64"));
  expect(darkest).toBeGreaterThan(35);
  await page.setViewportSize(size);
  await openFromMenu(page, "Options");
  const colours = page.getByRole("radiogroup", { name: "Header picture colours" });
  await expect(colours.getByRole("radio", { name: "Real colours" })).toBeChecked();
  await colours.getByRole("radio", { name: "Colour scheme" }).click();
  await expect(colours.getByRole("radio", { name: "Colour scheme" })).toBeChecked();
  await page.screenshot({ path: `${OUT}/options-header-picture.png` });
  await expect
    .poll(async () => {
      const now = await ground();
      return now !== null && now !== real;
    })
    .toBe(true);
  // Kept for the next start.
  await page.reload();
  await expect(page.locator(".header-art canvas")).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem("edexo.headerArt.colours"))).toBe("scheme");
  await openFromMenu(page, "Options");
  const how = page.getByRole("radiogroup", { name: "Header picture", exact: true });
  await how.getByRole("radio", { name: "Off" }).click();
  await expect(page.locator(".header-art canvas")).toHaveCount(0);
  await expect(colours).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("notices: Send a test notice puts one on the bell", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Options");
  await optionsPage(page, "notices").click();
  await page.getByRole("button", { name: "Send a test notice" }).click();
  await expect(page.getByText(/Sent: look at the bell/)).toBeVisible();
  const items = await page.request.get("/api/state?channel=app").then((r) => r.json());
  expect(JSON.stringify(items)).toContain("Test notice");
  expect(errors).toEqual([]);
});

test("streamer view: the app with nothing to click", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?view=stream");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("html")).toHaveAttribute("data-streamer", "1");
  await expect(page.locator(".appbar-actions")).toBeHidden();
  await expect(page.locator(".snapshot-btn").first()).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".app-shell")!).pointerEvents)).toBe("none");
  // Nothing a viewer needs: the legal footer and the Live / FDev dots.
  await expect(page.locator(".app-legal-footer")).toBeHidden();
  await expect(page.locator('.app-legal-footer-coffee, a[href*="discord"]')).toHaveCount(0); // asks nothing of a stream
  await expect(page.locator(".appbar-status").first()).toBeHidden();
  await page.screenshot({ path: `${OUT}/streamer-view.png` });
  expect(errors).toEqual([]);
});

test("streamer view: the link's options hide the name, scale the page, drop the backdrop", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?view=stream&cmdr=0&zoom=1.25&bg=transparent");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("html")).toHaveAttribute("data-streamer-cmdr", "0");
  await expect(page.locator(".appbar-cmdr")).toBeHidden();
  const look = await page.evaluate(() => ({
    zoom: getComputedStyle(document.documentElement).zoom,
    bg: getComputedStyle(document.body).backgroundColor,
    backdrop: getComputedStyle(document.body, "::before").display,
  }));
  expect(look).toEqual({ zoom: "1.25", bg: "rgba(0, 0, 0, 0)", backdrop: "none" });
  await page.screenshot({ path: `${OUT}/streamer-view-options.png` });
  expect(errors).toEqual([]);
});

test("streamer view: shows the app as the streamer has it set up (settings mirrored)", async ({ page, browser }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".srow").first()).toBeVisible({ timeout: 60_000 });
  // The streamer switches Compact off: cards instead of rows.
  const compact = page.getByRole("button", { name: "Compact" });
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await compact.click();
  await expect(page.locator(".srow")).toHaveCount(0);
  /*
    No wait for the app's report (it checks once a second): the view must end up with the streamer's settings
    whether the report lands before it loads, while it starts, or after (serverChanges.ts calls every listener when
    its socket opens; with a 1.5 s wait here instead, the view missed a report landing in its first second under load).
  */
  // OBS is a browser of its own, with storage of its own.
  const obs = await browser.newContext({ baseURL: page.url() });
  const view = await obs.newPage();
  await view.goto("/?view=stream");
  await expect(view.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await expect(view.locator(".species-card").first()).toBeVisible();
  await expect(view.locator(".srow")).toHaveCount(0);
  // And back: the view follows within a couple of seconds.
  await compact.click();
  await expect(view.locator(".srow").first()).toBeVisible({ timeout: 10_000 });
  await obs.close();
  expect(errors).toEqual([]);
});

test("body order: the one a browser kept is taken over, and a pick holds in every window and after a reload", async ({ page, context }) => {
  const errors = watchErrors(page);
  const kept = () => page.evaluate(async () => ((await (await fetch("/api/state")).json()) as { bodySort?: string | null }).bodySort);
  await page.addInitScript(() => localStorage.setItem("edexo.bodySort", "alpha"));
  await page.goto("/");
  const order = page.getByRole("button", { name: "Order of the body tabs" });
  await expect(order).toContainText("Alphabetical", { timeout: 60_000 });
  const second = await context.newPage();
  await second.goto("/");
  await order.click();
  await page.getByRole("option", { name: "Closest" }).click();
  await expect(order).toContainText("Closest");
  await expect(second.getByRole("button", { name: "Order of the body tabs" })).toContainText("Closest", { timeout: 60_000 });
  expect(await kept()).toBe("closest");
  await page.reload(); // with the old one still in the browser
  await expect(order).toContainText("Closest", { timeout: 60_000 });
  await order.click();
  await page.getByRole("option", { name: "System order" }).click();
  await expect(order).toContainText("System order");
  await second.close();
  expect(errors).toEqual([]);
});

test("my discoveries: the bodies table exports as CSV", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "My discoveries");
  // It opens on the foot-scan tab, empty in the fixture; the bodies table has the fixture's bodies.
  await page.getByRole("tab", { name: "Bodies" }).click();
  const exportBtn = page.locator(".disc-export button").first();
  await expect(exportBtn).toBeVisible({ timeout: 30_000 });
  const [dl] = await Promise.all([page.waitForEvent("download"), exportBtn.click()]);
  expect(dl.suggestedFilename()).toMatch(/^edexo-.+\.csv$/);
  await page.screenshot({ path: `${OUT}/discoveries.png` });
  expect(errors).toEqual([]);
});

test("boxels: Add a boxel by any system of it, filter its systems, and the screen fits a phone", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Boxel");
  const screen = page.locator(".boxel-screen");
  await expect(screen).toBeVisible();
  // One field since the 2026-11-05 redesign. Empty, Add takes the boxel you are in; the fixture system has a
  // catalogue name, so there is none to take.
  await expect(screen.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await screen.getByLabel(/^Add a boxel/).fill("Eol Prou PX-T d3-5");
  await screen.getByRole("button", { name: "Add PX-T d3" }).click();
  await expect(screen.locator(".boxel-side__item", { hasText: "PX-T d3" })).toBeVisible();
  /*
    The boxel runs from -0 to the highest system anyone knows of (the galaxy index, when this machine has one) or
    the one pasted, whichever is higher, so the length depends on local data: at least -0 .. -5. The table may draw
    only the rows in view; aria-rowcount (header + rows) counts them all.
  */
  const table = screen.locator(".disc-table");
  await expect(table.locator("tbody tr", { hasText: "Eol Prou PX-T d3-5" }).first()).toBeVisible();
  const total = Number(await table.getAttribute("aria-rowcount")) - 1;
  expect(total).toBeGreaterThanOrEqual(6);
  // One search bar, and what it looks at. "d3-5" also takes -50 .. -59, -500 .. -599 … when the boxel is that long.
  await screen.getByRole("button", { name: "What the search looks at" }).click();
  await page.getByRole("option", { name: "a name" }).click();
  await screen.getByLabel("Show only systems with a name").fill("d3-5");
  const expected = Array.from({ length: total }, (_, n) => String(n)).filter((n) => n.startsWith("5")).length;
  await expect(table).toHaveAttribute("aria-rowcount", String(expected + 1));
  await expect(screen.locator(".boxel-filter")).toContainText(
    `${expected.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`,
  );
  await expect(table.locator("tbody tr", { hasText: "Eol Prou PX-T d3-5" }).first()).toBeVisible();
  await page.screenshot({ path: `${OUT}/boxels.png` });
  // A phone: cards, and no sideways scroll.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(screen.locator(".disc-card").first()).toBeVisible();
  expect(await page.evaluate(() => document.querySelector(".boxel-screen")!.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: `${OUT}/phone-boxels.png` });
  expect(errors).toEqual([]);
});

test("data value: the fleet carrier toggle takes 25 % off exploration (15 % at his own) and is saved", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /^Data value/ }).click();
  const toggle = page.getByLabel(/Selling at a fleet carrier/);
  await expect(toggle).toBeVisible();
  const before = await page.request.get("/api/state").then((r) => r.json());
  // Controlled by the server's answer: it ticks once the setting is saved and the state comes back.
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("· at a carrier").first()).toBeVisible();
  const after = await page.request.get("/api/state").then((r) => r.json());
  expect(after.sellAtFleetCarrier).toBe(true);
  expect(after.explorationFssValueCredits).toBe(Math.round(before.explorationFssValueCredits * 0.75));
  // His own carrier (owner, 2026-10-04): 15 %, offered only while the carrier toggle is on.
  const own = page.getByLabel(/My own carrier/);
  await own.click();
  await expect(own).toBeChecked();
  await expect(page.getByText("· at your carrier (−15 %)").first()).toBeVisible();
  const mine = await page.request.get("/api/state").then((r) => r.json());
  expect(mine.explorationFssValueCredits).toBe(Math.round(before.explorationFssValueCredits * 0.85));
  await own.click();
  await expect(own).not.toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByLabel(/My own carrier/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("system map: opens from the system card and draws the fixture body", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await page.locator(".sys-card__btn").first().click();
  const modal = page.locator(".system-map-modal, [aria-label*='System map' i]").first();
  await expect(modal).toBeVisible();
  // The map's own circles: with Tab view on it opens in a tab, and Main's hidden pane has icon circles too.
  await expect(page.locator(".tab-pane--systemMap svg circle, .system-map-modal svg circle").first()).toBeVisible();
  await page.screenshot({ path: `${OUT}/system-map.png` });
  // The legend folds and remembers it (plan 3.7).
  const legend = page.locator("details.system-map-legend");
  const wasOpen = await legend.evaluate((d) => (d as HTMLDetailsElement).open);
  await legend.locator("summary").click();
  await expect.poll(() => legend.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(!wasOpen);
  await legend.locator("summary").click();
  // A body on the map opens its facts.
  // A click event, not a mouse position: rings and markers may lie over the middle of the group.
  await page.locator("g.system-map-node-g").last().dispatchEvent("click");
  await expect(page.locator(".body-detail-kv-label").first()).toBeVisible();
  // Its tab's × closes the map (Escape, as a pop-up, with Tab view off).
  await closeScreen(page, "System map");
  await expect(page.locator("details.system-map-legend")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("encyclopedia: opens, lists species, and the search narrows them", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await openFromMenu(page, "Encyclopedia");
  // Within the encyclopedia: with Tab view on, Main's own species names are still in the page, hidden.
  await expect(page.locator(".encyclopedia-panel").getByText(/Aleoida|Bacterium|Stratum/).first()).toBeVisible({
    timeout: 30_000,
  });
  await page.screenshot({ path: `${OUT}/encyclopedia.png` });
  const count = () => page.locator(".ency-count strong").innerText().then(Number);
  await expect.poll(count).toBeGreaterThan(100);
  const all = await count();
  const search = page.getByRole("searchbox", { name: "Search species or genus" });
  await search.fill("Tussock");
  await expect.poll(count).toBeLessThan(all);
  // Text content, not innerText: cards below the fold are not drawn yet, and innerText reads them as "".
  const titles = () => page.locator(".encyclopedia-panel .encyclopedia-species-title").allTextContents();
  await expect.poll(async () => {
    const t = await titles();
    return t.length > 0 && t.every((x) => /Tussock/i.test(x));
  }).toBe(true);
  await search.fill("");
  await expect.poll(count).toBe(all);
  expect(errors).toEqual([]);
});

test("phone: the main view at 390 px keeps the body and its species", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".species-card, .srow").first()).toBeVisible();
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  // No sideways page scroll on a phone.
  expect(await noSideScroll()).toBe(true);
  await page.screenshot({ path: `${OUT}/phone-main.png`, fullPage: true });
  // A row unfolds its card on a phone too.
  await page.locator(".srow-main").first().click();
  await expect(page.locator(".species-card").first()).toBeVisible();
  expect(await noSideScroll()).toBe(true);
  // The Encyclopedia and the system map fit a phone.
  await openFromMenu(page, "Encyclopedia");
  await expect(page.locator(".encyclopedia-species-title").first()).toBeVisible({ timeout: 30_000 });
  expect(await noSideScroll()).toBe(true);
  await page.screenshot({ path: `${OUT}/phone-encyclopedia.png` });
  await closeScreen(page, "Encyclopedia");
  await expect(page.locator(".ency-search")).toHaveCount(0);
  await page.locator(".sys-card__btn").first().click();
  await expect(page.locator("details.system-map-legend")).toBeVisible();
  expect(await noSideScroll()).toBe(true);
  await page.screenshot({ path: `${OUT}/phone-system-map.png` });
  expect(errors).toEqual([]);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("touch: a tap shows a tooltip until the next tap elsewhere; small buttons get a 40 px hit area", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/");
    await expect(page.locator(".body-pane")).toBeVisible({ timeout: 60_000 });
    const anchor = page.locator(".tip-anchor").first();
    await anchor.scrollIntoViewIfNeeded();
    await anchor.tap();
    await expect(page.locator(".tip-bubble")).toBeVisible();
    await page.locator(".body-pane").tap({ position: { x: 5, y: 5 } });
    await expect(page.locator(".tip-bubble")).toHaveCount(0);
    // The app bar's icon buttons are under 40 px; their hit area is not.
    const hit = await page.evaluate(() => {
      const b = document.querySelector(".appbar-icon-btn");
      if (!b) return null;
      const cs = getComputedStyle(b, "::before");
      return { w: parseFloat(cs.width), h: parseFloat(cs.height), own: b.getBoundingClientRect().height };
    });
    expect(hit).not.toBeNull();
    expect(hit!.own).toBeLessThan(40);
    expect(hit!.w).toBeGreaterThanOrEqual(40);
    expect(hit!.h).toBeGreaterThanOrEqual(40);
    expect(errors).toEqual([]);
  });
});

/*
  The 3D galaxy map: the whole index loads, region names are placed, and moving close to Sol swaps the overview for
  precise tiles there.
*/
test("galaxy 3D: View > Performance draws less of the galaxy from step to step, and stays as it was set", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?screen=galaxy");
  type G = { stats: () => { phase: string; drawn: number; tilesWanted: number }; lookAt: (x: number, y: number, z: number, d: number) => void };
  const stats = () => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats());
  const near = () => page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.lookAt(0, 0, 0, 1500));
  await expect.poll(async () => (await stats())?.phase, { timeout: 60_000 }).toBe("ready");
  await near();
  await page.getByRole("button", { name: "View", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Performance" });
  await expect(slider).toHaveAttribute("aria-valuetext", "High");
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", "Ultra");
  await expect.poll(async () => (await stats())!.drawn, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  const ultra = await stats();
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect.poll(async () => (await stats())!.drawn, { timeout: 15_000 }).toBeLessThan(ultra!.drawn);
  await page.reload();
  await expect.poll(async () => (await stats())?.phase, { timeout: 60_000 }).toBe("ready");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", "Low");
  expect(errors).toEqual([]);
});

test("galaxy 3D: loads every system, names the regions, fetches close-up tiles near Sol", async ({ page }) => {
  const errors = watchErrors(page);
  // Drawn in software (playwright.config.ts) the map thins itself out (galaxy3d/capabilities.ts). Told of a graphics card
  // it loads everything, as it does for nearly everybody. The last test on purpose: the browser stays slow after it.
  await page.addInitScript(() => {
    const UNMASKED_RENDERER = 0x9246;
    const real = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name: number) {
      return name === UNMASKED_RENDERER ? "a graphics card" : real.call(this, name);
    };
  });
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto("/?screen=galaxy");
  type G = { stats: () => { phase: string; overviewPoints: number; tilesLoaded: number } };
  const stats = () => page.evaluate(() => (window as unknown as { __galaxy: G }).__galaxy.stats());
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __galaxy?: G }).__galaxy?.stats().phase), {
      timeout: 60_000,
    })
    .toBe("ready");
  expect((await stats()).overviewPoints).toBeGreaterThan(1_000_000);
  await expect(page.locator(".g3d-label").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("g3d-status")).toContainText("systems");
  await page.screenshot({ path: `${OUT}/galaxy-3d-top.png` });

  await page.evaluate(() =>
    (window as unknown as { __galaxy: { lookAt: (x: number, y: number, z: number, d: number) => void } }).__galaxy.lookAt(
      0,
      0,
      0,
      2500,
    ),
  );
  await expect.poll(async () => (await stats()).tilesLoaded, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("g3d-status")).toContainText("close-up");
  await page.screenshot({ path: `${OUT}/galaxy-3d-sol.png` });
  expect(errors).toEqual([]);
});
