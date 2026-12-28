import { describe, expect, test } from "bun:test";

import { faviconSvg } from "@/client/lib/accent-favicon";

describe("faviconSvg", () => {
  test("paints the moon in the given color", () => {
    expect(faviconSvg("oklch(70% 0.1 200)")).toContain(
      'r="3.5" fill="oklch(70% 0.1 200)"',
    );
  });

  test("matches the bundled favicon in the default accent", async () => {
    const css = await Bun.file(
      new URL("../styles/globals.css", import.meta.url),
    ).text();
    const blue =
      /\[data-accent="blue"\] \{[^}]*--primary-dark: ([^;]+);/.exec(css)?.[1] ??
      "";
    const bundled = await Bun.file(
      new URL("../assets/favicon.svg", import.meta.url),
    ).text();

    expect(faviconSvg(blue)).toBe(bundled);
  });
});
