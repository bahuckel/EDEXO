import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJournalHeads, gameCommander, journalOwners } from "../src/server/journalCommanders.js";
import { resolveUserSettingsJsonPath } from "../src/server/paths.js";

// The journal heads are kept across runs (1.4.4 §3: every start opened the head and the tail of all of them).
const line = (o: Record<string, unknown>) => JSON.stringify({ timestamp: "2026-12-02T10:00:00Z", ...o });
function journal(file: string, fid: string, name: string, last = "Music"): void {
  writeFileSync(
    file,
    [line({ event: "Fileheader", part: 1 }), line({ event: "Commander", FID: fid, Name: name }), line({ event: last })].join("\n") + "\n",
  );
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-heads-"));
  clearJournalHeads();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  clearJournalHeads();
  rmSync(dir, { recursive: true, force: true });
});
const savedFile = () => path.join(path.dirname(resolveUserSettingsJsonPath()), "journal-heads.json");

describe("journal heads across runs", () => {
  it("are saved, and a later run takes them while the file's size is unchanged", () => {
    const a = path.join(dir, "Journal.2026-12-01T100000.01.log");
    const b = path.join(dir, "Journal.2026-12-02T100000.01.log");
    journal(a, "F1111", "Alpha");
    journal(b, "F2222", "Beta");
    expect(journalOwners([a, b]).map((o) => o?.fid)).toEqual(["F1111", "F2222"]);
    vi.advanceTimersByTime(2500);
    expect(existsSync(savedFile())).toBe(true);
    const saved = JSON.parse(readFileSync(savedFile(), "utf8")) as { v: number; heads: Record<string, { fid: string }> };
    expect(saved.v).toBe(1);
    expect(saved.heads[a]!.fid).toBe("F1111");

    // A new run: the same size answers from the saved heads (the file is not read: the FID below is not seen) ...
    clearJournalHeads();
    journal(a, "F9999", "Alpha");
    expect(journalOwners([a, b])[0]?.fid).toBe("F1111");
  });

  it("reads again, in a later run, a file that named nobody and has grown since", () => {
    const a = path.join(dir, "Journal.2026-12-02T100000.01.log");
    writeFileSync(a, `${line({ event: "Fileheader", part: 1 })}\n`);
    expect(journalOwners([a])[0]).toBeNull();
    vi.advanceTimersByTime(2500);
    clearJournalHeads();
    journal(a, "F3333", "Gamma");
    expect(journalOwners([a])[0]?.fid).toBe("F3333");
  });

  it("reads only the newest file's end for Shutdown, also when it was settled before", () => {
    const a = path.join(dir, "Journal.2026-12-01T100000.01.log");
    const b = path.join(dir, "Journal.2026-12-02T100000.01.log");
    journal(a, "F1111", "Alpha", "Shutdown");
    journal(b, "F1111", "Alpha", "Music");
    expect(gameCommander([a, b])?.fid).toBe("F1111");
    // The older file was read as settled (no tail); asked as the newest it is read for its end.
    expect(gameCommander([a])).toBeNull();
    journal(b, "F1111", "Alpha", "Shutdown");
    expect(gameCommander([a, b])).toBeNull();
  });
});
