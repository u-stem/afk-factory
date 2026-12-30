import { describe, expect, test } from "bun:test";

import {
  answersEntryQuestion,
  asksToResolveConflict as serverAsksToResolveConflict,
  CHANGE_REQUEST_ENTRY_KINDS,
} from "@/server/domain/change-request";
import {
  asksToResolveConflict,
  holdsHumanEntry,
  isAutomaticResolutionNotStarting,
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  PULL_REQUEST_CONFLICT_ROW_TEXT,
  PULL_REQUEST_CONFLICT_TITLE,
  pullRequestConflictNotice,
  resolvesConflictLines,
} from "@/shared/pull-request-conflict-text";

const ASK = "「衝突の解消を依頼」を押す";

const CONFLICTING = {
  status: "in_review",
  kind: "feature",
  pullRequestConflicting: true,
  changeRequest: null,
  run: null,
} as const;

// 最新の実行が、衝突の解消の依頼で失敗した、修正の実行。
const FAILED_REVISION = {
  originRunId: "run-1",
  result: "failed",
  failureKind: "conflict_unsupported",
} as const;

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
    expect(PULL_REQUEST_CONFLICT_ASK_LABEL).toBe("衝突の解消を依頼");
  });
});

describe("resolvesConflictLines", () => {
  test("tells that the run also resolves the conflict", () => {
    expect(resolvesConflictLines({ resolvesConflict: true })).toEqual([
      "この回は既定のブランチの取り込みと、衝突があればその解消も含みます。",
    ]);
  });

  test("has no line for a run that does not merge the default branch", () => {
    expect(resolvesConflictLines({ resolvesConflict: false })).toEqual([]);
  });

  test("has no line for a run of a server that does not send the field", () => {
    expect(resolvesConflictLines({})).toEqual([]);
  });
});

describe("asksToResolveConflict", () => {
  test("is true when the queued request has a conflict entry", () => {
    expect(
      asksToResolveConflict([{ kind: "screen" }, { kind: "conflict" }]),
    ).toBe(true);
  });

  test("is true when the factory queued the request to resolve it", () => {
    expect(asksToResolveConflict([{ kind: "auto_conflict" }])).toBe(true);
  });

  test("is false when the queued request has only other entries", () => {
    expect(asksToResolveConflict([{ kind: "screen" }])).toBe(false);
  });
});

describe("asksToResolveConflict and the one of the server", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "answer the same for an entry of the kind %s",
    (kind) => {
      expect(asksToResolveConflict([{ kind }])).toBe(
        serverAsksToResolveConflict([{ kind }]),
      );
    },
  );
});

describe("holdsHumanEntry", () => {
  test.each(["screen", "conflict"])(
    "is true for an entry of the kind %s",
    (kind) => {
      expect(holdsHumanEntry([{ kind: "issue_comment" }, { kind }])).toBe(true);
    },
  );

  test.each(["auto_conflict", "issue_comment", "review_comment", "review"])(
    "is false for an entry of the kind %s",
    (kind) => {
      expect(holdsHumanEntry([{ kind }])).toBe(false);
    },
  );
});

describe("holdsHumanEntry and the one of the server", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "answers the same for an entry of the kind %s",
    (kind) => {
      expect(holdsHumanEntry([{ kind }])).toBe(
        answersEntryQuestion("startsWithoutAutoRun", kind),
      );
    },
  );
});

describe("isAutomaticResolutionNotStarting", () => {
  test("is true for a request that the factory queued and that does not start", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "auto_conflict" }],
        willStart: false,
      }),
    ).toBe(true);
  });

  test("is true when only comments are next to the entry of the factory", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "auto_conflict" }, { kind: "issue_comment" }],
        willStart: false,
      }),
    ).toBe(true);
  });

  test("is false when the request starts", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "auto_conflict" }],
        willStart: true,
      }),
    ).toBe(false);
  });

  test("is false for a request that a human asked for, even when it does not start", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "conflict" }],
        willStart: false,
      }),
    ).toBe(false);
  });

  test("is false when a typed entry is next to the entry of the factory", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "auto_conflict" }, { kind: "screen" }],
        willStart: false,
      }),
    ).toBe(false);
  });

  test("is false for a request that does not ask to resolve the conflict", () => {
    expect(
      isAutomaticResolutionNotStarting({
        entries: [{ kind: "issue_comment" }],
        willStart: false,
      }),
    ).toBe(false);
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
      "このままではマージできません。「衝突の解消を依頼」を押すとファクトリーが既定のブランチを取り込み、衝突を解消して PR に push します。GitHub かローカルで解消して push することもできます。",
    );
  });

  test("lets the item ask for the resolution", () => {
    expect(pullRequestConflictNotice(CONFLICTING, ASK)?.resolution).toBe(
      "available",
    );
  });

  test("lets the item ask when the queued request has no conflict entry", () => {
    const notice = pullRequestConflictNotice(
      {
        ...CONFLICTING,
        changeRequest: { entries: [{ kind: "screen" }], willStart: true },
      },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
  });

  test("gives no notice while the resolution is asked for", () => {
    expect(
      pullRequestConflictNotice(
        {
          ...CONFLICTING,
          changeRequest: { entries: [{ kind: "conflict" }], willStart: true },
        },
        ASK,
      ),
    ).toBeUndefined();
  });

  test("gives no notice while the resolution is asked for together with a question", () => {
    expect(
      pullRequestConflictNotice(
        {
          ...CONFLICTING,
          changeRequest: {
            entries: [{ kind: "screen" }, { kind: "conflict" }],
            willStart: true,
          },
        },
        ASK,
      ),
    ).toBeUndefined();
  });

  describe("a request that a human asked for, that does not start", () => {
    // リポジトリの印は、人が頼んだ依頼も止める。ボタンは、人が頼んだ依頼には何もしない。
    test.each<[readonly string[]]>([
      [["conflict"]],
      [["auto_conflict", "conflict"]],
      [["screen", "auto_conflict"]],
    ])("gives no notice for the entries %p", (kinds) => {
      expect(
        pullRequestConflictNotice(
          {
            ...CONFLICTING,
            changeRequest: {
              entries: kinds.map((kind) => ({ kind })),
              willStart: false,
            },
          },
          ASK,
        ),
      ).toBeUndefined();
    });
  });

  describe("a request of the factory that does not start", () => {
    const WAITING = {
      ...CONFLICTING,
      changeRequest: {
        entries: [{ kind: "auto_conflict" }],
        willStart: false,
      },
    };

    test("gives the notice with the button, because the person can ask", () => {
      expect(pullRequestConflictNotice(WAITING, ASK)?.resolution).toBe(
        "available",
      );
    });

    test("says that the queued resolution does not start now, and what asking does", () => {
      expect(pullRequestConflictNotice(WAITING, ASK)?.detail).toBe(
        "このままではマージできません。並べてある衝突の解消は今は始まりません。「衝突の解消を依頼」を押すと実行の枠が空いたときに始めます。GitHub かローカルで解消して push することもできます。",
      );
    });

    test.each([
      [null, "実行の枠が空いたときに始めます。"],
      [
        "repository_unavailable",
        "リポジトリを使えるようになったときに始めます。",
      ],
      ["usage_limited", "利用の上限が解除されたときに始めます。"],
      ["repository_busy", "同じリポジトリの作業が終わったときに始めます。"],
      ["pull_request_busy", "この PR の別の作業が終わったときに始めます。"],
      ["docker_busy", "VM が空いたときに始めます。"],
      ["docker_not_ready", "Docker Sandboxes の準備ができたときに始めます。"],
      [
        "docker_login_missing",
        "VM で使う Claude にログインしたときに始めます。",
      ],
      [
        "docker_github_login",
        "Docker Sandboxes から GitHub の認証を消したときに始めます。",
      ],
      ["held", "更新の準備が終わったときに始めます。"],
      ["update_pending", "新しいバージョンへの更新が終わったときに始めます。"],
      // 表にない値は、新しいサーバーの知らない値と同じに扱う。
      ["auto_run_off", "あなたの依頼として扱います。"],
    ] as const)(
      "says when the resolution starts after asking, while %s stops it",
      (cause, sentence) => {
        const notice = pullRequestConflictNotice(
          {
            ...WAITING,
            changeRequest: {
              ...WAITING.changeRequest,
              askedWait: cause === null ? null : { cause },
            },
          },
          ASK,
        );

        expect(notice?.detail).toBe(
          `このままではマージできません。並べてある衝突の解消は今は始まりません。「衝突の解消を依頼」を押すと${sentence}GitHub かローカルで解消して push することもできます。`,
        );
      },
    );

    test("tells an item of the setup to solve it by hand, as before", () => {
      expect(
        pullRequestConflictNotice({ ...WAITING, kind: "setup" }, ASK)
          ?.resolution,
      ).toBe("manual");
    });

    test("tells a conflict that the factory cannot resolve to solve it by hand", () => {
      expect(
        pullRequestConflictNotice({ ...WAITING, run: FAILED_REVISION }, ASK)
          ?.resolution,
      ).toBe("manual");
    });
  });

  test("tells an item of the setup to solve the conflict by hand", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, kind: "setup" },
      ASK,
    );

    expect([notice?.resolution, notice?.detail]).toEqual([
      "manual",
      "このままではマージできません。GitHub かローカルで衝突を解消して PR のブランチに push してください。解消すると、次に PR を確認したときにこの知らせが消えます。",
    ]);
  });

  test("tells the person to solve a conflict that the factory cannot, after the last revision refused it", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, run: FAILED_REVISION },
      ASK,
    );

    expect([notice?.resolution, notice?.detail]).toEqual([
      "manual",
      "ファクトリーでは解消できない種類の衝突です。GitHub かローカルで衝突を解消して PR のブランチに push してください。",
    ]);
  });

  test("lets the item ask again after the last revision left the markers", () => {
    const notice = pullRequestConflictNotice(
      {
        ...CONFLICTING,
        run: { ...FAILED_REVISION, failureKind: "conflict_unresolved" },
      },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
  });

  test("lets the item ask when the last run failed for another reason", () => {
    const notice = pullRequestConflictNotice(
      {
        ...CONFLICTING,
        run: { ...FAILED_REVISION, failureKind: "checks_failed" },
      },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
  });

  test("lets the item ask when the run that was refused is not the last one any more", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, run: { ...FAILED_REVISION, result: "succeeded" } },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
  });

  test("lets the item ask when the failed run is not a revision", () => {
    const notice = pullRequestConflictNotice(
      { ...CONFLICTING, run: { ...FAILED_REVISION, originRunId: null } },
      ASK,
    );

    expect(notice?.resolution).toBe("available");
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
