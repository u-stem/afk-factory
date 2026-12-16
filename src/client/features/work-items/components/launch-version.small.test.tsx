import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LaunchVersion } from "@/client/features/work-items/components/launch-version";

function html(): string {
  return renderToStaticMarkup(<LaunchVersion version="2.1.348" />);
}

// 描いた HTML から、読み上げに残らない部分(aria-hidden)を除いて、タグを除いた文字を取り出す。
function accessibleText(markup: string): string {
  return markup
    .replace(/<span aria-hidden="true"[^>]*>[^<]*<\/span>/g, "")
    .replace(/<[^>]*>/g, "");
}

describe("LaunchVersion", () => {
  test("is named Claude Code and the version for assistive technology at every width", () => {
    expect(accessibleText(html())).toBe("Claude Code 2.1.348");
  });

  test("hides the product name visually below the sm breakpoint without removing it", () => {
    expect(html()).toContain(
      '<span class="max-sm:sr-only">Claude Code </span>',
    );
  });

  test("shows a v before the version only below the sm breakpoint", () => {
    expect(html()).toContain(
      '<span aria-hidden="true" class="sm:hidden">v</span>',
    );
  });
});
