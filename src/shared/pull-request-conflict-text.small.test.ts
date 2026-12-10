import { describe, expect, test } from "bun:test";

import {
  PULL_REQUEST_CONFLICT_ROW_TEXT,
  PULL_REQUEST_CONFLICT_TITLE,
  pullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";

describe("the texts of a conflicting pull request", () => {
  test("titles the conflict with the default branch", () => {
    expect(PULL_REQUEST_CONFLICT_TITLE).toBe(
      "PR が既定のブランチと衝突しています",
    );
  });

  test("tells the row that the pull request conflicts", () => {
    expect(PULL_REQUEST_CONFLICT_ROW_TEXT).toBe("衝突しています");
  });
});

describe("pullRequestConflictNotice", () => {
  test("titles the notice of an item in review whose pull request conflicts", () => {
    expect(
      pullRequestConflictNotice({
        status: "in_review",
        pullRequestConflicting: true,
      })?.title,
    ).toBe("PR が既定のブランチと衝突しています");
  });

  test("tells how to solve the conflict without asking for a change request", () => {
    expect(
      pullRequestConflictNotice({
        status: "in_review",
        pullRequestConflicting: true,
      })?.detail,
    ).toBe(
      "このままではマージできません。GitHub か手元で衝突を解消して、PR のブランチに push してください。解消すると、次に PR を確かめたときに、この知らせが消えます。",
    );
  });

  test("gives no notice while the pull request does not conflict", () => {
    expect(
      pullRequestConflictNotice({
        status: "in_review",
        pullRequestConflicting: false,
      }),
    ).toBeUndefined();
  });

  test("gives no notice for a reported investigation that carries a conflict mark", () => {
    expect(
      pullRequestConflictNotice({
        status: "reported",
        pullRequestConflicting: true,
      }),
    ).toBeUndefined();
  });

  test("gives no notice for an item that is not in review", () => {
    expect(
      pullRequestConflictNotice({
        status: "running",
        pullRequestConflicting: true,
      }),
    ).toBeUndefined();
  });
});
