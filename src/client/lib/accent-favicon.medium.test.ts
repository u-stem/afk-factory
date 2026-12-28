import { describe, expect, test } from "bun:test";

import { faviconSvg } from "@/client/lib/accent-favicon";

describe("faviconSvg", () => {
  test("turns the tile over and swaps the moon on a dark tab", () => {
    const svg = faviconSvg({ onBlack: "lightpink", onWhite: "deeppink" });
    const [light = "", dark = ""] = svg.split("@media");

    expect([
      light.includes(".tile { fill: #0a0a0a; }"),
      light.includes(".moon { fill: lightpink; }"),
      dark.includes(".tile { fill: #fafafa; }"),
      dark.includes(".moon { fill: deeppink; }"),
    ]).toEqual([true, true, true, true]);
  });

  test("matches the bundled favicon in the default accent", async () => {
    const css = await Bun.file(
      new URL("../styles/globals.css", import.meta.url),
    ).text();
    const blue = /\[data-accent="blue"\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const valueOf = (name: string) =>
      new RegExp(`${name}: ([^;]+);`).exec(blue)?.[1] ?? "";
    const bundled = await Bun.file(
      new URL("../assets/favicon.svg", import.meta.url),
    ).text();

    expect(
      faviconSvg({
        onBlack: valueOf("--primary-dark"),
        onWhite: valueOf("--primary-light"),
      }),
    ).toBe(bundled);
  });
});
