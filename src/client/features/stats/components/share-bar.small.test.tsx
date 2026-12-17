import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import type { ShareBar } from "@/client/features/stats/lib/share-bar";

function render(
  bar: ShareBar | undefined,
  tone: "accent" | "rest" = "accent",
): string {
  return renderToStaticMarkup(<ShareBarTrack bar={bar} tone={tone} />);
}

describe("ShareBarTrack", () => {
  test("draws nothing without a bar", () => {
    expect(render(undefined)).toBe("");
  });

  test("is left out of the screen reader", () => {
    expect(render({ percent: 40, hasTotal: true })).toContain(
      'aria-hidden="true"',
    );
  });

  test("sets the length of the fill by the share", () => {
    expect(render({ percent: 40, hasTotal: true })).toContain("width:40%");
  });

  test("fills with the accent colour on an ordinary row", () => {
    expect(render({ percent: 40, hasTotal: true })).toContain("bg-primary");
  });

  test("fills with grey on a muted row", () => {
    expect(render({ percent: 40, hasTotal: true }, "rest")).toContain(
      "bg-muted-foreground/80",
    );
  });

  test("does not fill with the accent colour on a muted row", () => {
    expect(render({ percent: 40, hasTotal: true }, "rest")).not.toContain(
      "bg-primary",
    );
  });

  test("shows the whole as a track in the muted background", () => {
    expect(render({ percent: 40, hasTotal: true })).toMatch(
      /rounded-full bg-muted(?![-\w])/,
    );
  });

  test("keeps at least 2px of fill for a share above 0", () => {
    expect(render({ percent: 0.5, hasTotal: true })).toContain("min-w-[2px]");
  });

  test("draws only the track for a share of 0", () => {
    expect(render({ percent: 0, hasTotal: true })).not.toContain("width:");
  });

  test("keeps the track visible for a share of 0", () => {
    expect(render({ percent: 0, hasTotal: true })).not.toContain("invisible");
  });

  test("keeps the height but hides the track without a total", () => {
    expect(render({ percent: 0, hasTotal: false })).toContain("invisible");
  });

  test("is a span, which a definition list row can hold", () => {
    expect(render({ percent: 40, hasTotal: true })).toStartWith("<span");
  });

  test("does not animate the fill", () => {
    expect(render({ percent: 40, hasTotal: true })).not.toContain("transition");
  });

  test("takes the placement from the caller", () => {
    expect(
      renderToStaticMarkup(
        <ShareBarTrack
          bar={{ percent: 1, hasTotal: true }}
          tone="accent"
          className="mt-2"
        />,
      ),
    ).toContain("mt-2");
  });
});
