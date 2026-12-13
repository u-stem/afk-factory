import { describe, expect, test } from "bun:test";

import {
  issueChangeAckFailureOf,
  issueChangeTakeInOf,
} from "@/client/features/work-items/lib/issue-change";

describe("issueChangeTakeInOf", () => {
  test("is a request for an item in review that takes one", () => {
    expect(
      issueChangeTakeInOf({
        status: "in_review",
        kind: "feature",
        changeRequest: null,
      }),
    ).toBe("request");
  });

  test("is a request for an item in review that has a request queued", () => {
    expect(
      issueChangeTakeInOf({
        status: "in_review",
        kind: "feature",
        changeRequest: {},
      }),
    ).toBe("request");
  });

  test("is an edit for an item in review that takes no request", () => {
    expect(
      issueChangeTakeInOf({
        status: "in_review",
        kind: "setup",
        changeRequest: null,
      }),
    ).toBe("edit");
  });

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "failed",
  ] as const)("is an edit for an item that is %s", (status) => {
    expect(
      issueChangeTakeInOf({ status, kind: "bug", changeRequest: null }),
    ).toBe("edit");
  });

  test("is a redo for the result of an investigation that waits to be read", () => {
    expect(
      issueChangeTakeInOf({
        status: "reported",
        kind: "investigation",
        changeRequest: null,
      }),
    ).toBe("redo");
  });

  test("is an edit for an investigation that waits to run", () => {
    expect(
      issueChangeTakeInOf({
        status: "todo",
        kind: "investigation",
        changeRequest: null,
      }),
    ).toBe("edit");
  });
});

describe("issueChangeAckFailureOf", () => {
  test("reloads and says so when the item is gone", () => {
    expect(issueChangeAckFailureOf("not_found")).toEqual({
      reload: true,
      message: "確認済みにできませんでした。項目が見つかりません。",
    });
  });

  test.each(["network", "server", "conflict"] as const)(
    "asks to try again for a failure (%s)",
    (reason) => {
      expect(issueChangeAckFailureOf(reason)).toEqual({
        reload: false,
        message: "確認済みにできませんでした。もう一度お試しください。",
      });
    },
  );
});
