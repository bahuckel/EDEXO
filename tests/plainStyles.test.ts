import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT = path.join(__dirname, "..", "src", "client");

describe("styles that go missing without a word", () => {
  /** Tailwind reads the sources as text: `tw:m-[0_0_12px]${…}` is no class name to it, so none is made. */
  it("no tw: class is written right against a template's ${", () => {
    const hits = (readdirSync(CLIENT, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => (readFileSync(path.join(CLIENT, f), "utf8").match(/tw:[^\s"'`]*\$\{/g) ?? []).map((m) => `${f}: ${m}`));
    expect(hits).toEqual([]);
  });

  it("a link without a class of its own has the scheme's colour, and gives way to any class", () => {
    const css = readFileSync(path.join(CLIENT, "styles", "shell.css"), "utf8");
    expect(css).toMatch(/:where\(a:any-link\) \{\s*color: var\(--accent-bright\);/);
  });
});
