import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  DIAGRAM_PALETTES,
  renderDiagram,
} from "@/client/diagram/render-diagram";

const css = await Bun.file(
  join(import.meta.dir, "../styles/globals.css"),
).text();

// テーマの規則の中の、灰色のトークンの値を、16進の色にする。
function tokenOf(theme: "light" | "dark", name: string): string {
  const [, rule] = css.split(theme === "light" ? "\n:root {" : "\n.dark {");
  const value = new RegExp(`--${name}: oklch\\(([\\d.]+) 0 0\\);`).exec(
    rule ?? "",
  )?.[1];
  if (value === undefined) throw new Error(`no grey token ${name}`);
  // 色味のない OKLCH は、明るさの3乗が、線形 sRGB の値になる。
  const linear = Number(value) ** 3;
  const encoded =
    linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  const hex = Math.round(encoded * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${hex.repeat(3)}`;
}

describe("the look of a diagram", () => {
  test.each(["light", "dark"] as const)(
    "has the same greys as the page (%s)",
    (theme) => {
      const { background, text, fill, line } = DIAGRAM_PALETTES[theme];

      expect<Record<string, string>>({ background, text, fill, line }).toEqual({
        background: tokenOf(theme, "background"),
        text: tokenOf(theme, "foreground"),
        fill: tokenOf(theme, "muted"),
        line: tokenOf(theme, "muted-foreground"),
      });
    },
  );

  test("has the fonts of the page, without the emoji fonts", async () => {
    const fonts = /--font-sans:\s*([^;]+);/.exec(css)?.[1] ?? "";
    const names = (list: string) =>
      list.split(",").map((name) => name.trim().replaceAll(/["']|&quot;/g, ""));

    const { light } = await renderDiagram("flowchart LR\n  A --> B", 504);
    const drawn = /--mermaid-fontFamily,([^)]*)\)/.exec(light)?.[1] ?? "";

    expect(names(drawn)).toEqual(
      names(fonts).filter(
        (name) => !name.includes("Emoji") && !name.includes("Symbol"),
      ),
    );
  });
});
