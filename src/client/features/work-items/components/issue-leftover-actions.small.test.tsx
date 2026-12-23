import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { IssueLeftoverActions } from "@/client/features/work-items/components/issue-leftover-actions";
import { leftoverNoticeOf } from "@/client/features/work-items/lib/issue-leftover";

const ISSUE_URL = "https://github.com/acme/api/issues/7";

describe("IssueLeftoverActions", () => {
  test.each([
    ["both choices", "open", true, ["閉じる", "残す"]],
    ["only keeping an Issue of another repository", "open", false, ["残す"]],
    ["no choice while the Issue is being closed", "closing", false, []],
  ] as const)("offers %s", (_case, state, closable, expected) => {
    const shown = renderToStaticMarkup(
      <IssueLeftoverActions
        notice={leftoverNoticeOf({ state, closable })}
        issueUrl={ISSUE_URL}
        closeButton={<button type="button">閉じる</button>}
        keepButton={<button type="button">残す</button>}
      />,
    );
    const buttons = [...shown.matchAll(/<button[^>]*>([^<]*)/g)];

    expect(buttons.map(([, name]) => name)).toEqual([...expected]);
    expect(shown).toContain(`href="${ISSUE_URL}"`);
  });
});
