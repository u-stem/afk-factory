import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RunsHeading } from "@/client/features/work-items/components/runs-heading";

const html = (...costs: number[]) =>
  renderToStaticMarkup(
    <RunsHeading runs={costs.map((costUsd) => ({ costUsd }))} />,
  );

describe("RunsHeading", () => {
  test("names the runs and gives their total cost beside the heading", () => {
    expect(html(2.29, 0.61)).toMatch(
      /<h2[^>]*>実行<\/h2><span[^>]*>合計 \$2\.90<\/span>/,
    );
  });

  test("is not there for one run, whose own row shows the same amount", () => {
    expect(html(7.9)).toBe("");
  });
});
