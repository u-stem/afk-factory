import { describe, expect, test } from "bun:test";

import {
  asksToResolveConflict,
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  PULL_REQUEST_CONFLICT_ROW_TEXT,
  PULL_REQUEST_CONFLICT_TITLE,
  pullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";

const ASK = "「衝突の解消を頼む」を押す";

const CONFLICTING = {
  status: "in_review",
  kind: "feature",
  pullRequestConflicting: true,
  changeRequest: null,
} as const;

const QUEUED_CONFLICT = {
  entries: [{ kind: "conflict" }],
};

describe("the texts of a conflicting pull request", () => {
  test("titles the conflict with the default branch", () => {
    expect(PULL_REQUEST_CONFLICT_TITLE).toBe(
      "PR が既定のブランチと衝突しています",
    );
  });

  test("tells the row that the pull request conflicts", () => {
    expect(PULL_REQUEST_CONFLICT_ROW_TEXT).toBe("衝突しています");
  });

  test("names the operation that asks for the resolution", () => {
    expect(PULL_REQUEST_CONFLICT_ASK_LABEL).toBe("衝突の解消を頼む");
  });
});

describe("asksToResolveConflict", () => {
  test("is true when the queued request has a conflict entry", () => {
    expect(
      asksToResolveConflict([{ kind: "screen" }, { kind: "conflict" }]),
    ).toBe(true);
  });

  test("is false when the queued request has only other entries", () => {
    expect(asksToResolveConflict([{ kind: "screen" }])).toBe(false);
  });
});

describe("pullRequestConflictNotice", () => {
  test("titles the notice of an item in review whose pull request conflicts", () => {
    expect(pullRequestConflictNotice(CONFLICTING, ASK)?.title).toBe(
      "PR が既定のブランチと衝突しています",
    );
  });

  test("tells how to ask for the resolution with the operation it is given", () => {
    expect(pullRequestConflictNotice(CONFLICTING, ASK)?.detail).toBe(
      "このままではマージできません。「衝突の解消を頼む」を押すと、ファクトリーが既定のブランチを取り込み、衝突を解消して PR に push します。GitHub か手元で解消して push することもできます。",
    );
  });

  test("lets the item ask for the resolution", () => {
    expect(pullRequestConflictNotice(CONFLICTING, ASK)?.resolution).toBe(
      "available",
    );
  });

  test("lets the item ask when the queued request has no conflict entry", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, changeRequest: { entries: [{ kind: "screen" }] } },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
  });

  test("tells that the resolution is already asked for", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, changeRequest: QUEUED_CONFLICT },
      ASK,
    );

    expect([notice?.resolution, notice?.detail]).toEqual([
      "requested",
      "衝突の解消を頼んであります。修正の実行が始まると、既定のブランチを取り込んで解消します。",
    ]);
  });

  test("tells an item of the setup to solve the conflict by hand", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, kind: "setup" },
      ASK,
    );

    expect([notice?.resolution, notice?.detail]).toEqual([
      "unavailable",
      "このままではマージできません。GitHub か手元で衝突を解消して、PR のブランチに push してください。解消すると、次に PR を確かめたときに、この知らせが消えます。",
    ]);
  });

  test("gives no notice while the pull request does not conflict", () => {
    expect(
      pullRequestConflictNotice(
        { ...CONFLICTING, pullRequestConflicting: false },
        ASK,
      ),
    ).toBeUndefined();
  });

  test("gives no notice for a reported investigation that carries a conflict mark", () => {
    expect(
      pullRequestConflictNotice(
        { ...CONFLICTING, kind: "investigation", status: "reported" },
        ASK,
      ),
    ).toBeUndefined();
  });

  test("gives no notice for an item that is not in review", () => {
    expect(
      pullRequestConflictNotice({ ...CONFLICTING, status: "running" }, ASK),
    ).toBeUndefined();
  });
});
