import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatDetails } from "@/client/features/stats/components/stat-details";
import type { DetailGroup } from "@/client/features/stats/lib/stats-view";

const GROUPS: readonly DetailGroup[] = [
  {
    id: "pullRequests",
    title: "PR",
    rows: [
      { id: "count", label: "PR の件数", value: "12", nested: false },
      { id: "reason", label: "方針違い", value: "1", nested: true },
    ],
  },
  {
    id: "flow",
    title: "流れ",
    rows: [{ id: "retry", label: "やり直した回数", value: "0", nested: false }],
  },
];

describe("StatDetails", () => {
  test("names each group", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).toContain(">流れ</h3>");
  });

  test("writes each row as a label and a value", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).toContain(">PR の件数</dt>");
  });

  test("right-aligns the values with equal-width digits", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).toContain("text-right tabular-nums");
  });

  test("writes a dash in the muted colour", () => {
    const html = renderToStaticMarkup(
      <StatDetails
        groups={[
          {
            id: "g",
            title: "流れ",
            rows: [{ id: "r", label: "名前", value: "—", nested: false }],
          },
        ]}
      />,
    );
    expect(html).toContain("&#x27;] text-muted-foreground");
  });

  test("keeps the normal colour for a value", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).not.toContain("&#x27;] text-muted-foreground");
  });

  test("leaves the bottom of the last row without padding", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).toContain("last:pb-0");
  });

  test("indents a nested row", () => {
    const html = renderToStaticMarkup(<StatDetails groups={GROUPS} />);
    expect(html).toContain("pl-4");
  });
});
