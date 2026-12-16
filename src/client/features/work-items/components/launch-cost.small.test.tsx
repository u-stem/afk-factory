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

  test("does not push itself to the right with an auto margin", () => {
    expect(html()).not.toContain("ml-auto");
  });

  test("never shrinks", () => {
    expect(html()).toContain("shrink-0");
  });

  test("leaves the sight of every header narrower than the breakpoint of the version but not the reading", () => {
    expect(html()).toContain("@max-md:sr-only");
  });
});
