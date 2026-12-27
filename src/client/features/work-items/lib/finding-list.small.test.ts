import { describe, expect, test } from "bun:test";

import {
  findingStatusSummary,
  replyCaption,
  replyPostParts,
  splitLocation,
  toggled,
} from "@/client/features/work-items/lib/finding-list";
import type { ReplyPost } from "@/shared/api-types";

describe("splitLocation", () => {
  test.each([
    [
      "src/orders/list.ts:24",
      { folder: "src/orders/", file: "list.ts", line: ":24" },
    ],
    ["list.ts:24", { folder: "", file: "list.ts", line: ":24" }],
    ["src/list.ts:9-12", { folder: "src/", file: "list.ts", line: ":9-12" }],
    ["docs/list.md", { folder: "docs/", file: "list.md", line: "" }],
  ])("splits %s so that only the folder can be cut", (location, parts) => {
    expect(splitLocation(location)).toEqual(parts);
  });
});

describe("replyCaption", () => {
  test("does not repeat the kind that the status says", () => {
    expect(replyCaption("declined", "decline")).toBeNull();
  });

  test.each(["failed", "fixing", null] as const)(
    "names the kind when the status is %s",
    (status) => {
      expect(replyCaption(status, "decline")).toBe("見送り");
    },
  );
});

describe("findingStatusSummary", () => {
  test.each<[string, Parameters<typeof findingStatusSummary>[0], string]>([
    ["a single finding", ["fixed"], "修正済み"],
    ["findings that are all fixed", ["fixed", "fixed"], "すべて修正済み"],
    ["findings that are all being fixed", ["fixing", "fixing"], "修正中"],
    ["findings of a run that failed", ["failed", "failed"], "修正に失敗"],
    [
      "findings that ended differently, the most settled first",
      ["declined", "fixed", "answered", "fixed"],
      "修正済み2件、見送り1件、回答済み1件",
    ],
    [
      "findings of which one has no outcome",
      ["fixed", null, "fixed"],
      "修正済み2件",
    ],
  ])("sums up %s", (_case, statuses, text) => {
    expect(findingStatusSummary(statuses)).toBe(text);
  });

  test("is null when no finding has an outcome", () => {
    expect(findingStatusSummary([null, null])).toBeNull();
  });
});

describe("replyPostParts", () => {
  const URL = "https://github.com/acme/web/pull/7#discussion_r1";
  const POSTED: ReplyPost = {
    state: "posted",
    reason: null,
    url: URL,
    retry: true,
    thread: { state: "resolved", reason: null, retry: true },
  };

  test("has nothing to warn about when the reply was posted and the thread resolved", () => {
    expect(replyPostParts(POSTED)).toEqual({
      alerts: [],
      done: ["GitHub に返信しました", "スレッドを解決しました"],
      link: URL,
    });
  });

  test("says only the reply when the thread was not tried", () => {
    expect(replyPostParts({ ...POSTED, thread: null }).done).toEqual([
      "GitHub に返信しました",
    ]);
  });

  test("warns about a reply that was held", () => {
    expect(
      replyPostParts({
        ...POSTED,
        state: "held",
        reason: "leak_scan_failed",
        url: null,
        thread: null,
      }),
    ).toEqual({
      alerts: [
        "GitHub への返信を止めました（秘密の値の走査を終えられなかったため）",
      ],
      done: [],
      link: null,
    });
  });

  test("warns about a thread that stayed open after the reply was posted", () => {
    expect(
      replyPostParts({
        ...POSTED,
        thread: { state: "skipped", reason: "thread_has_replies", retry: true },
      }),
    ).toEqual({
      alerts: ["スレッドを解決していません（ほかの人の返信があるため）"],
      done: ["GitHub に返信しました"],
      link: URL,
    });
  });

  test("does not warn about a reply that is being posted", () => {
    expect(
      replyPostParts({ ...POSTED, state: "posting", url: null, thread: null }),
    ).toEqual({ alerts: [], done: ["GitHub に返信しています"], link: null });
  });

  test("has nothing to say without a record", () => {
    expect(replyPostParts(null)).toEqual({ alerts: [], done: [], link: null });
  });
});

describe("toggled", () => {
  test("opens a row that was closed and keeps the others open", () => {
    expect([...toggled(new Set(["a"]), "b")]).toEqual(["a", "b"]);
  });

  test("closes a row that was open", () => {
    expect([...toggled(new Set(["a", "b"]), "a")]).toEqual(["b"]);
  });
});
