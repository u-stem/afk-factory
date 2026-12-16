import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LaunchCost } from "@/client/features/work-items/components/launch-cost";

function html(): string {
  return renderToStaticMarkup(
    <LaunchCost text="$0.33" hiddenClassName="@max-[22.5rem]:sr-only" />,
  );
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

  test("takes the class that hides it from the caller, so that the header decides the width", () => {
    expect(html()).toContain("@max-[22.5rem]:sr-only");
  });

  test("never breaks inside the amount", () => {
    expect(html()).toContain("whitespace-nowrap");
  });

  test("lines the digits up", () => {
    expect(html()).toContain("tabular-nums");
  });
});
