import { describe, expect, test } from "bun:test";

import { problemsOf } from "@/client/features/proposals/lib/proposal-problems";
import type { AuditProposalDetail } from "@/shared/api-types";

const NOW = new Date("2026-12-29T03:00:00.000Z");
const TIME_ZONE = "Asia/Tokyo";

type Finding = AuditProposalDetail["findings"][number];

function finding(day: number, overrides: Partial<Finding> = {}): Finding {
  return {
    workItemId: `audit-${day}`,
    workItemNumber: day,
    pullRequest: `acme/store-web#${day}`,
    severity: "minor",
    at: `2026-12-${String(day).padStart(2, "0")}T01:00:00.000Z`,
    text: { title: `Problem ${day}`, body: "It broke." },
    afterFix: false,
    ...overrides,
  };
}

function view(
  findings: readonly Finding[],
  workItem: AuditProposalDetail["workItem"] = null,
) {
  return problemsOf({ findings: [...findings], workItem }, NOW, TIME_ZONE);
}

const DONE = {
  id: "item-94",
  number: 94,
  status: "done",
  finishedAt: "2026-12-12T01:00:00.000Z",
} as const;

describe("problemsOf", () => {
  test("shows the newest problem with its source", () => {
    expect(view([finding(13), finding(11)]).newest).toEqual({
      key: "audit-13 0",
      title: "Problem 13",
      body: "It broke.",
      audit: { id: "audit-13", text: "監査 AFK-13" },
      pullRequest: {
        text: "store-web#13",
        url: "https://github.com/acme/store-web/pull/13",
      },
      day: "12月13日",
    });
  });

  test("lists the other problems from the newest", () => {
    expect(
      view([finding(13), finding(11), finding(9)]).earlier.map(
        ({ title }) => title,
      ),
    ).toEqual(["Problem 11", "Problem 9"]);
  });

  test("drops the backticks around a name in the title of a problem", () => {
    const text = { title: "`read` が2回動く", body: "It broke." };

    expect(view([finding(13, { text })]).newest?.title).toBe("read が2回動く");
  });

  test("gives two problems of one audit different keys", () => {
    const { newest, earlier } = view([finding(13), finding(13)]);

    expect(newest?.key).not.toBe(earlier[0]?.key);
  });

  test.each([
    [null, undefined],
    ["store-web 13", { text: "store-web 13", url: undefined }],
  ])("reads the pull request %p", (pullRequest, expected) => {
    expect(view([finding(13, { pullRequest })]).newest?.pullRequest).toEqual(
      expected,
    );
  });

  test("says that a problem could not be read", () => {
    expect(view([finding(13, { text: null })]).newest).toMatchObject({
      title: "この問題の文は、読めませんでした",
      body: undefined,
    });
  });

  test("puts the mark of the fix between the problems after it and before it", () => {
    const { later, fix, earlier } = view(
      [
        finding(13, { afterFix: true }),
        finding(11, { afterFix: true }),
        finding(15),
      ],
      DONE,
    );

    expect([later.map(({ title }) => title), fix, earlier.length]).toEqual([
      ["Problem 11"],
      { itemId: "item-94", itemText: "AFK-94", day: "12月12日" },
      1,
    ]);
  });

  test.each([
    ["no problem came after the fix", DONE, false],
    ["there is no task", null, true],
    ["the time of the fix is unknown", { ...DONE, finishedAt: null }, true],
  ])("leaves out the mark when %s", (_case, workItem, afterFix) => {
    expect(view([finding(13, { afterFix })], workItem).fix).toBeUndefined();
  });

  test("shows nothing for a proposal without a problem", () => {
    expect(view([])).toEqual({
      newest: undefined,
      later: [],
      fix: undefined,
      earlier: [],
    });
  });
});
