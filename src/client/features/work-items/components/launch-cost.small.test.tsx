import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LaunchCost } from "@/client/features/work-items/components/launch-cost";

function html(): string {
  return renderToStaticMarkup(<LaunchCost text="$0.33" />);
}

describe("LaunchCost", () => {
  test("shows the cost as written", () => {
    expect(html().replace(/<[^>]*>/g, "")).toContain("$0.33");
  });

  test("is named a cost for assistive technology", () => {
    expect(html()).toContain('<span class="sr-only">費用 </span>');
  });

  test("moves to the right end of the header", () => {
    expect(html()).toContain("ml-auto");
  });

  test("never breaks inside the amount", () => {
    expect(html()).toContain("whitespace-nowrap");
  });

  test("lines the digits up", () => {
    expect(html()).toContain("tabular-nums");
  });
});
