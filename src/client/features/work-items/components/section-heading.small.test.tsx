import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SectionHeading } from "@/client/features/work-items/components/section-heading";

describe("SectionHeading", () => {
  test("puts the note beside the heading, not in its name", () => {
    expect(
      renderToStaticMarkup(
        <SectionHeading id="runs" label="実行" aside="合計 $18.14" />,
      ),
    ).toMatch(/<h2 id="runs"[^>]*>実行<\/h2><span[^>]*>合計 \$18\.14<\/span>/);
  });

  test("is only the heading when there is nothing to add", () => {
    expect(
      renderToStaticMarkup(<SectionHeading label="サブタスク" />),
    ).not.toContain("<span");
  });
});
