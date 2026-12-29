import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { BrandLabel } from "@/client/components/brand-label";

function render(serverVersion: string | null): string {
  return renderToStaticMarkup(<BrandLabel serverVersion={serverVersion} />);
}

describe("BrandLabel", () => {
  test("writes only the name, as it always was, when there is no version", () => {
    expect(render(null)).toBe(
      '<span class="font-semibold tracking-tight">AFK Factory</span>',
    );
  });

  test("keeps the name in the first line", () => {
    expect(render("v0.2.0")).toStartWith(
      '<span class="font-semibold tracking-tight block truncate">AFK Factory</span>',
    );
  });

  test("cuts the name with an ellipsis when a version is shown", () => {
    expect(render("v0.2.0")).toContain(
      'tracking-tight block truncate">AFK Factory',
    );
  });

  test("writes the version in the second line", () => {
    expect(render("v0.2.0")).toContain("v0.2.0</span>");
  });

  test("cuts the version with an ellipsis", () => {
    expect(render("v0.2.0")).toMatch(
      /class="[^"]*\btruncate\b[^"]*"[^>]*><span class="sr-only">/,
    );
  });

  test("starts the spoken version with a hidden バージョン", () => {
    expect(render("v0.2.0")).toContain(
      '<span class="sr-only">バージョン: </span>',
    );
  });

  test("lines the digits up", () => {
    expect(render("v0.2.0")).toContain("tabular-nums");
  });

  test("is not a link", () => {
    expect(render("v0.2.0")).not.toContain("<a");
  });

  test("is not a button", () => {
    expect(render("v0.2.0")).not.toContain("<button");
  });

  test("has no tooltip", () => {
    expect(render("v0.2.0")).not.toContain("title=");
  });

  test("has no tabindex of its own", () => {
    expect(render("v0.2.0")).not.toContain("tabindex");
  });
});
