import { describe, expect, test } from "bun:test";

import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { IssueOmissions } from "@/client/features/work-items/components/issue-omissions";

const PR_URL = "https://github.com/acme/web/pull/12";

// 文節の切れ目の印と、タグを除いた文字。
function textOf(
  omissions: ComponentProps<typeof IssueOmissions>["omissions"],
  pullRequestUrl: string | null = PR_URL,
): string {
  return html(omissions, pullRequestUrl).replaceAll(/<[^>]*>/g, "");
}

function html(
  omissions: ComponentProps<typeof IssueOmissions>["omissions"],
  pullRequestUrl: string | null = PR_URL,
): string {
  return renderToStaticMarkup(
    <IssueOmissions omissions={omissions} pullRequestUrl={pullRequestUrl} />,
  );
}

describe("IssueOmissions", () => {
  test("shows each part with its reason and who left it out", () => {
    expect(
      textOf({
        kind: "listed",
        parts: [
          { part: "Sorting", reason: "Too big", decidedBy: "agent" },
          { part: "Export", reason: null, decidedBy: "human" },
        ],
      }),
    ).toBe(
      "PR に入れなかった部分Sorting理由: Too bigエージェントの判断で入れなかったExport人が承認した要件で外した",
    );
  });

  test("shows the text of the agent as it is, not as Markdown", () => {
    expect(
      textOf({
        kind: "listed",
        parts: [
          { part: "**A** [b](c)", reason: "`d`", decidedBy: "unreadable" },
        ],
      }),
    ).toContain("**A** [b](c)理由: `d`");
  });

  test("tells that nothing was left out", () => {
    expect(textOf({ kind: "listed", parts: [] })).toBe(
      "PR に入れなかった部分: なし",
    );
  });

  test("tells that the parts are unknown, with a link to the pull request", () => {
    const shown = html({ kind: "unknown" });

    expect([
      shown.includes(`href="${PR_URL}"`),
      textOf({ kind: "unknown" }).includes("確かめられません"),
      shown.includes("なし"),
    ]).toEqual([true, true, false]);
  });

  test("has no link without the address of the pull request", () => {
    expect(html({ kind: "unknown" }, null)).not.toContain("<a");
  });
});
