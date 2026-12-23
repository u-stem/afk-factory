import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { leftoverIssue, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import {
  OMISSION_DECIDER_TEXTS,
  renderLeftoverIssues,
} from "@/cli/render/issue-leftover";
import {
  DECIDER_LABELS,
  REVISED_BY_HUMAN_LABEL,
} from "@/server/domain/pr-omissions";
import type { IssueLeftover } from "@/shared/api-types";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function rowOf(overrides: Partial<IssueLeftover>): string | undefined {
  const item = leftoverIssue();
  return renderLeftoverIssues(
    [
      toSafe({
        ...item,
        issueLeftover: { ...item.issueLeftover, ...overrides },
      }),
    ],
    PLAIN,
  )[1];
}

describe("renderLeftoverIssues", () => {
  test("shows the item, its Issue, the state and the number of the parts", () => {
    const row = rowOf({});

    expect(
      ["#16", "並べ替えを足す", "acme/web#7", "開いたまま", "2件"].filter(
        (text) => row?.includes(text) !== true,
      ),
    ).toEqual([]);
  });

  test.each([
    ["unreadable", "確かめられません"],
    ["closing", "閉じる予定"],
    ["close_failed", "閉じられませんでした"],
  ] as const)("shows the state %s", (state, text) => {
    expect(rowOf({ state })).toContain(text);
  });

  test("does not tell an Issue that cannot be read as open", () => {
    expect(rowOf({ state: "unreadable" })).not.toContain("開いたまま");
  });

  test("tells that nothing was left out", () => {
    expect(rowOf({ omissions: { kind: "listed", parts: [] } })).toContain(
      "なし",
    );
  });

  test("does not tell that nothing was left out when the parts are unknown", () => {
    const row = rowOf({ omissions: { kind: "unknown" } });

    expect([row?.includes("確かめられません"), row?.includes("なし")]).toEqual([
      true,
      false,
    ]);
  });
});

// 層の規則で、CLI は server の内側の値を import できない。写した文が、PR の本文の文と食い違っていないかを、ここで突き合わせる。
describe("OMISSION_DECIDER_TEXTS", () => {
  test("agrees with the text of the pull request", () => {
    expect(OMISSION_DECIDER_TEXTS).toMatchObject({
      ...DECIDER_LABELS,
      human_request: REVISED_BY_HUMAN_LABEL,
    });
  });
});
