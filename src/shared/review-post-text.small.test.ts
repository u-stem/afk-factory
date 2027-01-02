import { describe, expect, test } from "bun:test";

import {
  rereviewFacts,
  rereviewLimitNote,
  reviewIsOnGithub,
  reviewPostFacts as factsOf,
  reviewPostLine as lineOf,
  type ReviewPostView,
  reviewReadsNote,
  reviewReadsText,
  reviewUnreadFilesNote,
  threadResolveLines,
  UNREAD_FILES_LISTED,
} from "@/shared/review-post-text";

type Post = NonNullable<ReviewPostView["post"]>;

// 「やり直す」を押せない画面(完了のタスク)を、既定にする。押せる画面は、`canRetry` で渡す。
function reviewPostFacts(post: ReviewPostView, canRetry = false) {
  return factsOf(post, canRetry);
}

function reviewPostLine(post: ReviewPostView, canRetry = false) {
  return lineOf(post, canRetry);
}

function view(
  post: Partial<Post> | null,
  overrides: Partial<ReviewPostView> = {},
): ReviewPostView {
  return {
    enabled: true,
    trigger: "label",
    followsHeadSha: null,
    rereviewsLeft: 3,
    rereviewLimit: 3,
    lineComments: 2,
    requested: false,
    requestedEntry: null,
    requestable: false,
    reviewOn: true,
    threadResolves: [],
    readsCheck: "confined",
    readCount: 4,
    unreadFiles: null,
    post:
      post === null
        ? null
        : {
            state: "posted",
            reason: null,
            attempts: 1,
            final: false,
            unwatched: false,
            url: null,
            draft: false,
            status: null,
            updatedAt: "2026-12-11T09:00:00.000Z",
            ...post,
          },
    ...overrides,
  };
}

describe("reviewIsOnGithub", () => {
  test("is true for a review that was sent", () => {
    expect(
      reviewIsOnGithub(
        view({ state: "posted", url: "https://github.com/acme/blog/pull/1" }),
      ),
    ).toBe(true);
  });

  test("is true for a review that was sent, with or without a link", () => {
    expect(reviewIsOnGithub(view({ state: "posted", url: null }))).toBe(true);
  });

  test.each([
    "posted_draft",
    "posting",
    "held",
    "skipped",
    "failed",
    "unknown",
    "waiting_pending_review",
    "discarded",
  ] as const)("is false for a review in the state %s", (state) => {
    expect(
      reviewIsOnGithub(
        view({ state, url: "https://github.com/acme/blog/pull/1" }),
      ),
    ).toBe(false);
  });

  test("is false for a review without a record", () => {
    expect(reviewIsOnGithub(view(null))).toBe(false);
  });

  test("is false for a run that is not a review", () => {
    expect(reviewIsOnGithub(null)).toBe(false);
  });
});

describe("reviewPostLine", () => {
  const URL = "https://github.com/acme/blog/pull/1";

  test("says nothing of a review that was sent", () => {
    expect(
      reviewPostLine(view({ state: "posted", url: URL, status: "success" })),
    ).toEqual({ lines: [], url: null });
  });

  test("keeps the note that the findings were put into the body", () => {
    expect(
      reviewPostLine(view({ state: "posted", url: URL, reason: "body_only" }))
        .lines,
    ).toEqual([
      "GitHub が指摘の場所を受け付けなかったので、指摘は本文にまとめました。",
    ]);
  });

  test("keeps the sentence that the status could not be set", () => {
    expect(
      reviewPostLine(view({ state: "posted", url: URL, status: "failed" }))
        .lines,
    ).toEqual(["コミットステータスは付けられませんでした。"]);
  });

  test("keeps the sentence that the review was written later", () => {
    expect(
      reviewPostLine(view({ state: "posted", url: URL }, { requested: true }))
        .lines,
    ).toEqual(["依頼を受けて、あとから投稿しました。"]);
  });

  test("gives the sentences and the link of a draft as they are", () => {
    expect(
      reviewPostLine(view({ state: "posted_draft", url: URL, draft: true })),
    ).toEqual(
      reviewPostFacts(view({ state: "posted_draft", url: URL, draft: true })),
    );
  });

  test("gives the sentence of a review that was not written as it is", () => {
    expect(reviewPostLine(view(null, { enabled: false }))).toEqual(
      reviewPostFacts(view(null, { enabled: false })),
    );
  });
});

describe("rereviewLimitNote", () => {
  const LIMIT =
    "自動の再レビューは上限の3回に達しました。ラベルを付け直すとまた自動で始まります。";

  test("tells that the limit was reached", () => {
    expect(
      rereviewLimitNote(view({}, { trigger: "reply", rereviewsLeft: 0 })),
    ).toBe(LIMIT);
  });

  test("says the same as the line of the re-review of afktory show", () => {
    expect(
      rereviewFacts(view({}, { trigger: "reply", rereviewsLeft: 0 })),
    ).toContain(LIMIT);
  });

  test("is null while re-reviews are left", () => {
    expect(
      rereviewLimitNote(view({}, { trigger: "reply", rereviewsLeft: 1 })),
    ).toBeNull();
  });

  test("is null when a reply cannot start a re-review under the post", () => {
    expect(
      rereviewLimitNote(
        view({}, { trigger: "reply", rereviewsLeft: 0, lineComments: 0 }),
      ),
    ).toBeNull();
  });

  test("is null while the number of the line comments is unknown", () => {
    expect(
      rereviewLimitNote(
        view({}, { trigger: "reply", rereviewsLeft: 0, lineComments: null }),
      ),
    ).toBeNull();
  });
});

describe("reviewReadsNote", () => {
  test("is null when only the work folder was read", () => {
    expect(reviewReadsNote(view(null, { readsCheck: "confined" }))).toBeNull();
  });

  test("is null for a run that is not checked", () => {
    expect(reviewReadsNote(view(null, { readsCheck: null }))).toBeNull();
  });

  test("tells that a place outside the folder was read", () => {
    expect(reviewReadsNote(view(null, { readsCheck: "outside" }))).toBe(
      "作業のフォルダの外を読んだ読み出しがあります。",
    );
  });

  test.each([
    ["reads_outside", "outside"],
    ["reads_unknown_form", "unknown_form"],
    ["reads_unconfirmed", "unconfirmed"],
  ] as const)(
    "is null when the post was held for the reason %s, as the sentence of the post says it",
    (reason, readsCheck) => {
      expect(
        reviewReadsNote(view({ state: "held", reason }, { readsCheck })),
      ).toBeNull();
    },
  );

  test("tells the places when the post was held without a reason", () => {
    expect(
      reviewReadsNote(
        view({ state: "held", reason: null }, { readsCheck: "outside" }),
      ),
    ).toBe("作業のフォルダの外を読んだ読み出しがあります。");
  });

  test("tells the places when the post was held for another reason", () => {
    expect(
      reviewReadsNote(
        view(
          { state: "held", reason: "leak_found" },
          { readsCheck: "outside" },
        ),
      ),
    ).toBe("作業のフォルダの外を読んだ読み出しがあります。");
  });

  test("tells the places of a post that was not held", () => {
    expect(
      reviewReadsNote(view({ state: "posted" }, { readsCheck: "outside" })),
    ).toBe("作業のフォルダの外を読んだ読み出しがあります。");
  });

  test("tells that the places could not be confirmed", () => {
    expect(reviewReadsNote(view(null, { readsCheck: "unconfirmed" }))).toBe(
      reviewReadsText(view(null, { readsCheck: "unconfirmed" })),
    );
  });
});

describe("reviewPostFacts", () => {
  test("says that nothing was written because the posting is off", () => {
    expect(reviewPostFacts(view(null, { enabled: false }))).toEqual({
      lines: ["GitHub には投稿していません。「レビューの投稿」が無効です。"],
      url: null,
    });
  });

  test("says that nothing was written yet when the posting is on", () => {
    expect(reviewPostFacts(view(null)).lines).toEqual([
      "GitHub にはまだ投稿していません。まもなく投稿します。",
    ]);
  });

  test("says that the post was asked for and waits for the round", () => {
    expect(
      reviewPostFacts(view(null, { enabled: false, requested: true })).lines,
    ).toEqual(["GitHub への投稿を受け付けました。まもなく投稿します。"]);
  });

  test("says that the request is kept while the review of pull requests is off", () => {
    expect(
      reviewPostFacts(view(null, { requested: true, reviewOn: false })).lines,
    ).toEqual([
      "GitHub への投稿を受け付けました。「PR のレビュー」が無効です。有効にすると投稿します。",
    ]);
  });

  test.each(["posted", "posted_draft"] as const)(
    "says that the review was written later when a human asked for it (%s)",
    (state) => {
      expect(
        reviewPostFacts(view({ state }, { requested: true })).lines.at(1),
      ).toBe("依頼を受けて、あとから投稿しました。");
    },
  );

  test("does not say that the review was written later when nobody asked", () => {
    expect(reviewPostFacts(view({ state: "posted" })).lines).toEqual([
      "GitHub に投稿しました。",
    ]);
  });

  test("does not say that the review was written later when it was not written", () => {
    expect(
      reviewPostFacts(
        view({ state: "held", reason: "leak_found" }, { requested: true }),
      ).lines,
    ).toEqual([
      "GitHub への投稿を止めました。レビューに秘密の値に見えるものがあります。",
    ]);
  });

  test("says why a review was not written when the pull request moved after the request", () => {
    expect(
      reviewPostFacts(
        view({ state: "skipped", reason: "head_moved" }, { requested: true }),
      ).lines,
    ).toEqual([
      "GitHub に投稿しませんでした。依頼の後に PR の先頭がレビューしたコミットから動きました。",
    ]);
  });

  test("tells the user to send or discard the pending review while it waits", () => {
    expect(
      reviewPostFacts(view({ state: "waiting_pending_review" })).lines,
    ).toEqual([
      "GitHub への投稿を待っています。GitHub にあるあなたの未送信のレビューを送信するか破棄してください。その後に投稿します。",
    ]);
  });

  test("says that the post is in progress", () => {
    expect(reviewPostFacts(view({ state: "posting" })).lines).toEqual([
      "GitHub に投稿しています。",
    ]);
  });

  test("gives the link of a review that was sent", () => {
    expect(
      reviewPostFacts(
        view({
          state: "posted",
          url: "https://github.com/acme/blog/pull/7#pullrequestreview-77",
        }),
      ),
    ).toEqual({
      lines: ["GitHub に投稿しました。"],
      url: "https://github.com/acme/blog/pull/7#pullrequestreview-77",
    });
  });

  test("tells the user to read and send a draft on GitHub", () => {
    expect(
      reviewPostFacts(view({ state: "posted_draft", draft: true })).lines,
    ).toEqual([
      "未送信の下書きとして GitHub に投稿しました。GitHub で読んで送信してください。",
    ]);
  });

  test("says that the outcome is not known", () => {
    expect(
      reviewPostFacts(view({ state: "unknown", reason: "unknown_outcome" }))
        .lines,
    ).toEqual([
      "GitHub に投稿できたか分かりません。まもなく GitHub を読んで確認します。確認できなければこのまま残ります。",
    ]);
  });

  test.each([
    [
      "local_path",
      "GitHub への投稿を止めました。レビューに、短い名前に書き換えられないこの Mac のパスかユーザー名があります。",
    ],
    [
      "leak_found",
      "GitHub への投稿を止めました。レビューに秘密の値に見えるものがあります。",
    ],
    [
      "reads_outside",
      "GitHub への投稿を止めました。エージェントが作業のフォルダの外を読みました。",
    ],
    [
      "reads_unknown_form",
      "GitHub への投稿を止めました。エージェントの出力に知らない形がありました。読んだ場所を確認できないので投稿しません。",
    ],
    [
      "reads_unconfirmed",
      "GitHub への投稿を止めました。エージェントが読んだ場所を確認しきれませんでした。確認できないものは投稿しません。",
    ],
  ] as const)("says why a review was held (%s)", (reason, sentence) => {
    expect(reviewPostFacts(view({ state: "held", reason })).lines).toEqual([
      sentence,
    ]);
  });

  test("says that a review was held even when the reason is not known", () => {
    expect(
      reviewPostFacts(view({ state: "held", reason: null })).lines,
    ).toEqual(["GitHub への投稿を止めました。"]);
  });

  test.each([
    [
      "before_enabled",
      "GitHub に投稿しませんでした。このレビューが終わった後に「レビューの投稿」を有効にしたためです。",
    ],
    [
      "window_expired",
      "GitHub に投稿しませんでした。レビューが終わってから、3日を過ぎました。",
    ],
    [
      "repository_unregistered",
      "GitHub に投稿しませんでした。リポジトリがプロダクトに登録されていません。",
    ],
    [
      "pull_request_closed",
      "GitHub に投稿しませんでした。PR が閉じられました。",
    ],
    [
      "pull_request_merged",
      "GitHub に投稿しませんでした。PR がマージされました。",
    ],
    [
      "pull_request_unreadable",
      "GitHub に投稿しませんでした。GitHub が PR を返しません。",
    ],
    [
      "label_missing",
      "GitHub に投稿しませんでした。ラベルが PR から外されました。",
    ],
    [
      "label_not_yours",
      "GitHub に投稿しませんでした。ラベルをあなたが付けたものと確認できませんでした。",
    ],
  ] as const)("says why a review was not posted (%s)", (reason, sentence) => {
    expect(reviewPostFacts(view({ state: "skipped", reason })).lines).toEqual([
      sentence,
    ]);
  });

  test("says that a review was not posted even when the reason is not known", () => {
    expect(
      reviewPostFacts(view({ state: "skipped", reason: null })).lines,
    ).toEqual(["GitHub に投稿しませんでした。"]);
  });

  test("says that GitHub refused and how many times it was tried", () => {
    expect(
      reviewPostFacts(
        view({ state: "failed", reason: "rejected", attempts: 2 }),
      ).lines,
    ).toEqual([
      "GitHub に拒否されたため投稿できませんでした。2回試しました。時間をおいて数回まで再試行します。",
    ]);
  });

  test("says that it will not try again after the last attempt, and how to run the review again", () => {
    expect(
      reviewPostFacts(
        view({ state: "failed", reason: "rejected", attempts: 3, final: true }),
      ).lines,
    ).toEqual([
      "GitHub に拒否されたため投稿できませんでした。3回試して終えました。",
    ]);
  });

  test("says that the draft that is in the way is the one of the factory", () => {
    expect(
      reviewPostFacts(
        view({ state: "waiting_pending_review", reason: "factory_draft" }),
      ).lines,
    ).toEqual([
      "GitHub への投稿を待っています。ファクトリーが前に投稿した下書きが GitHub に残っています。GitHub で送信するか破棄してください。その後に投稿します。",
    ]);
  });

  test("says that the draft that is in the way is the one of the user", () => {
    expect(
      reviewPostFacts(view({ state: "waiting_pending_review" })).lines,
    ).toEqual([
      "GitHub への投稿を待っています。GitHub にあるあなたの未送信のレビューを送信するか破棄してください。その後に投稿します。",
    ]);
  });

  test("says that a draft was thrown away", () => {
    expect(reviewPostFacts(view({ state: "discarded" })).lines).toEqual([
      "下書きは GitHub で破棄されました。再投稿はしません。",
    ]);
  });

  describe("the hint to run the review again", () => {
    const HINT = "「やり直す」でもう一度レビューできます。";

    test.each([
      ["a draft that was thrown away", { state: "discarded" }],
      [
        "a post that was not made as the head moved",
        { state: "skipped", reason: "head_moved" },
      ],
      [
        "a post that failed for the last time",
        { state: "failed", reason: "rejected", attempts: 3, final: true },
      ],
    ] as const)(
      "follows the sentence of %s when the item can be retried",
      (_name, post) => {
        expect(reviewPostFacts(view(post), true).lines.at(1)).toBe(HINT);
      },
    );

    test.each([
      ["a draft that was thrown away", { state: "discarded" }],
      [
        "a post that was not made as the head moved",
        { state: "skipped", reason: "head_moved" },
      ],
      [
        "a post that failed for the last time",
        { state: "failed", reason: "rejected", attempts: 3, final: true },
      ],
      [
        "an outcome that stays unknown",
        { state: "unknown", reason: "unknown_expired" },
      ],
    ] as const)(
      "is left out for %s when the item cannot be retried",
      (_name, post) => {
        expect(reviewPostFacts(view(post), false).lines).toHaveLength(1);
      },
    );

    test("keeps the sentence that another review is added after the hint for an unknown outcome", () => {
      expect(
        reviewPostFacts(
          view({ state: "unknown", reason: "unknown_expired" }),
          true,
        ).lines.at(1),
      ).toBe(`${HINT}同じコミットにもう1つレビューが載ります。`);
    });

    test("does not add the sentence of another review without the hint", () => {
      expect(
        reviewPostFacts(
          view({ state: "unknown", reason: "unknown_expired" }),
          false,
        ).lines.join(""),
      ).not.toContain("同じ版にもう1つ");
    });

    test("is not added to a post that was not made for another reason", () => {
      expect(
        reviewPostFacts(
          view({ state: "skipped", reason: "pull_request_closed" }),
          true,
        ).lines,
      ).toHaveLength(1);
    });

    test("is not added to an outcome that is checked in the next round", () => {
      expect(
        reviewPostFacts(
          view({ state: "unknown", reason: "unknown_outcome" }),
          true,
        ).lines,
      ).toHaveLength(1);
    });

    test("is not added to a post that stopped at the rate limit", () => {
      expect(
        reviewPostFacts(
          view({ state: "failed", reason: "rate_limited", final: true }),
          true,
        ).lines,
      ).toHaveLength(1);
    });

    test("is not added to a post that is tried again by itself", () => {
      expect(
        reviewPostFacts(
          view({ state: "failed", reason: "rejected", attempts: 1 }),
          true,
        ).lines,
      ).toHaveLength(1);
    });

    test("is passed through the line of the result tab", () => {
      expect(
        reviewPostLine(view({ state: "discarded" }), true).lines.at(1),
      ).toBe(HINT);
    });
  });

  test("gives no link to a draft that was thrown away", () => {
    expect(
      reviewPostFacts(
        view({
          state: "discarded",
          url: "https://github.com/acme/blog/pull/1",
        }),
      ).url,
    ).toBeNull();
  });

  test("says that it stopped checking an unknown outcome after the period", () => {
    expect(
      reviewPostFacts(view({ state: "unknown", reason: "unknown_expired" }))
        .lines[0],
    ).toContain("確認を終えました。");
  });

  test("says that it checks an unknown outcome in the next round", () => {
    expect(
      reviewPostFacts(view({ state: "unknown", reason: "unknown_outcome" }))
        .lines[0],
    ).toContain("まもなく GitHub を読んで確認します。");
  });

  test.each([
    [
      "waiting_expired",
      "GitHub に投稿しませんでした。あなたの未送信のレビューを待つ間に、レビューが終わってから3日を過ぎました。",
    ],
    [
      "repository_renamed",
      "GitHub に投稿しませんでした。リポジトリの名前が記録した名前と違います。名前が変わったか、作り直されました。",
    ],
  ] as const)("says why a review was not posted (%s)", (reason, sentence) => {
    expect(reviewPostFacts(view({ state: "skipped", reason })).lines).toEqual([
      sentence,
    ]);
  });

  test("says that the status was turned into pending", () => {
    expect(
      reviewPostFacts(view({ state: "posted", status: "pending" })).lines,
    ).toEqual([
      "GitHub に投稿しました。",
      "コミットステータスを保留に書き換えました。同じコミットに指摘のあるレビューを投稿したためです。",
    ]);
  });

  test("says that a draft that was written long ago is not read back any more", () => {
    expect(
      reviewPostFacts(view({ state: "posted_draft", unwatched: true })).lines,
    ).toEqual([
      "未送信の下書きとして GitHub に投稿しました。30日を過ぎたので状態の確認を終えました。送信したか破棄したかは、ここに反映されません。",
    ]);
  });

  test("says that the earlier success is still on GitHub when it could not be overwritten", () => {
    expect(
      reviewPostFacts(view({ state: "posted", status: "pending_failed" }))
        .lines,
    ).toEqual([
      "GitHub に投稿しました。",
      "コミットステータスを保留に書き換えられませんでした。前のレビューが付けた成功が GitHub に残っています。同じコミットに指摘のあるレビューがあります。",
    ]);
  });

  test("says that the rate limit was hit", () => {
    expect(
      reviewPostFacts(view({ state: "failed", reason: "rate_limited" })).lines,
    ).toEqual([
      "GitHub の回数の上限に達したため投稿できませんでした。時間をおいて再試行します。",
    ]);
  });

  test.each([
    [
      "body_only",
      "GitHub が指摘の場所を受け付けなかったので、指摘は本文にまとめました。",
    ],
    [
      "commit_rejected",
      "GitHub がレビューしたコミットを受け付けなかったので、指摘は本文にまとめました。",
    ],
  ] as const)(
    "adds a note to a review that was written differently (%s)",
    (reason, note) => {
      expect(reviewPostFacts(view({ state: "posted", reason })).lines).toEqual([
        "GitHub に投稿しました。",
        note,
      ]);
    },
  );

  test("adds the state of the commit status", () => {
    expect(
      reviewPostFacts(view({ state: "posted", status: "success" })).lines,
    ).toEqual(["GitHub に投稿しました。", "コミットステータスを付けました。"]);
  });

  test("says that the commit status could not be set", () => {
    expect(
      reviewPostFacts(view({ state: "posted", status: "failed" })).lines,
    ).toEqual([
      "GitHub に投稿しました。",
      "コミットステータスは付けられませんでした。",
    ]);
  });
});

describe("reviewReadsText", () => {
  test("says that the agent read only inside the worktree, with the number of reads", () => {
    expect(reviewReadsText(view(null, { readsCheck: "confined" }))).toBe(
      "作業のフォルダの中だけです。読み出しは4回でした。",
    );
  });

  test("says that no file was read, when the check is confined and the count is zero", () => {
    expect(
      reviewReadsText(view(null, { readsCheck: "confined", readCount: 0 })),
    ).toBe(
      "作業のフォルダの外は読んでいません。ファイルは読まずに差分などだけで書きました。",
    );
  });

  test("says that the check did not reach the run", () => {
    expect(reviewReadsText(view(null, { readsCheck: "unconfirmed" }))).toBe(
      "読んだ場所を確認しきれませんでした。確認の記録が届いていないか、ツールの呼び出しと結果が対応しませんでした。",
    );
  });

  test("says that the output had a form that is not known", () => {
    expect(reviewReadsText(view(null, { readsCheck: "unknown_form" }))).toBe(
      "読んだ場所を確認できませんでした。エージェントの出力に知らない形がありました。",
    );
  });

  test("says that the agent read outside", () => {
    expect(reviewReadsText(view(null, { readsCheck: "outside" }))).toBe(
      "作業のフォルダの外を読んだ読み出しがあります。",
    );
  });

  test("says nothing for a run that is not checked", () => {
    expect(reviewReadsText(view(null, { readsCheck: null }))).toBeNull();
  });
});

describe("rereviewFacts", () => {
  const HEAD = "0123456789abcdef0123456789abcdef01234567";

  test("says nothing for the first review", () => {
    expect(rereviewFacts(view(null))).toBeNull();
  });

  test("says that the label added again started a re-review, and the version before", () => {
    expect(
      rereviewFacts(view(null, { trigger: "relabel", followsHeadSha: HEAD })),
    ).toEqual([
      "ラベルの付け直しを受けてもう一度レビューしました。",
      "前のレビューのコミットは 0123456 です。",
    ]);
  });

  test("says that the fix of the findings started the re-review, and the version before", () => {
    expect(
      rereviewFacts(view(null, { trigger: "fix", followsHeadSha: HEAD })),
    ).toEqual([
      "指摘を直す修正を受けてもう一度レビューしました。",
      "前のレビューのコミットは 0123456 です。",
    ]);
  });

  test("says nothing about the replies for a re-review after a fix", () => {
    expect(
      rereviewFacts(view({}, { trigger: "fix", lineComments: 2 })),
    ).toEqual(["指摘を直す修正を受けてもう一度レビューしました。"]);
  });

  test("leaves out the version before when there is none", () => {
    expect(
      rereviewFacts(view(null, { trigger: "relabel", followsHeadSha: null })),
    ).toEqual(["ラベルの付け直しを受けてもう一度レビューしました。"]);
  });

  test("says that a reply started the re-review and how many are left", () => {
    expect(
      rereviewFacts(
        view(null, {
          trigger: "reply",
          followsHeadSha: HEAD,
          rereviewsLeft: 2,
        }),
      ),
    ).toEqual([
      "指摘への返信を受けて自動でもう一度レビューしました。",
      "前のレビューのコミットは 0123456 です。",
      "自動の再レビューはあと2回までです。",
      "再レビューが始まるのはファクトリーの行のコメントへの返信だけです。",
    ]);
  });

  test("says that only a reply under a line comment starts a re-review", () => {
    expect(rereviewFacts(view(null, { trigger: "reply" }))?.at(-1)).toBe(
      "再レビューが始まるのはファクトリーの行のコメントへの返信だけです。",
    );
  });

  test("does not say how many are left when the post has no line comments", () => {
    expect(
      rereviewFacts(view({}, { trigger: "reply", lineComments: 0 }))?.join(
        "\n",
      ),
    ).not.toContain("あと");
  });

  test("says that a reply does not start a re-review when the post that was sent has no line comments", () => {
    expect(
      rereviewFacts(view({}, { trigger: "reply", lineComments: 0 }))?.at(-1),
    ).toBe(
      "この投稿には行のコメントがないので、返信では再レビューが始まりません。",
    );
  });

  test("says nothing about replies while the line comments are not known", () => {
    expect(
      rereviewFacts(view({}, { trigger: "reply", lineComments: null })),
    ).toEqual(["指摘への返信を受けて自動でもう一度レビューしました。"]);
  });

  test("says nothing about the line comments of a post that was not sent yet", () => {
    expect(
      rereviewFacts(
        view({ state: "posting" }, { trigger: "reply", lineComments: 0 }),
      ),
    ).toEqual(["指摘への返信を受けて自動でもう一度レビューしました。"]);
  });

  test("says that the limit was reached", () => {
    expect(
      rereviewFacts(
        view(null, { trigger: "reply", rereviewsLeft: 0, rereviewLimit: 3 }),
      )?.at(-2),
    ).toBe(
      "自動の再レビューは上限の3回に達しました。ラベルを付け直すとまた自動で始まります。",
    );
  });

  test("does not put the text of a reply or the name of its writer in the lines", () => {
    expect(
      rereviewFacts(view(null, { trigger: "reply" }))?.join("\n"),
    ).not.toMatch(/@|bob/);
  });
});

describe("threadResolveLines", () => {
  type Count = ReviewPostView["threadResolves"][number];
  const resolved: Count = {
    state: "resolved",
    reason: null,
    retry: true,
    count: 2,
  };
  const linesOf = (...threadResolves: Count[]) =>
    threadResolveLines(view(null, { threadResolves }));

  test("says nothing when the factory did not try to resolve a thread", () => {
    expect(linesOf()).toEqual([]);
  });

  test("says how many threads of the previous review were resolved", () => {
    expect(linesOf(resolved)).toEqual([
      "前の指摘のスレッドを2件解決しました。",
    ]);
  });

  test("says how many threads were resolved already", () => {
    expect(linesOf({ ...resolved, reason: "already_resolved" })).toEqual([
      "前の指摘のスレッド2件は解決済みでした。",
    ]);
  });

  test("says how many threads are gone", () => {
    expect(linesOf({ ...resolved, reason: "thread_gone" })).toEqual([
      "前の指摘のスレッド2件は消えていました。",
    ]);
  });

  test("says why the threads were not resolved, when GitHub did not return the pull request", () => {
    expect(
      linesOf({
        ...resolved,
        state: "skipped",
        reason: "pull_request_unreadable",
      }),
    ).toEqual([
      "前の指摘のスレッド2件は解決していません（GitHub から PR を読めなかったため）。",
    ]);
  });

  test("does not guess a reason that it does not know when the threads were not resolved", () => {
    expect(
      linesOf({ ...resolved, state: "skipped", reason: "thread_has_replies" }),
    ).toEqual(["前の指摘のスレッド2件は解決していません。"]);
  });

  test("says that a refusal is tried again", () => {
    expect(
      linesOf({ ...resolved, state: "failed", reason: "rejected" }),
    ).toEqual([
      "前の指摘のスレッド2件は GitHub が解決を受け付けませんでした。時間をおいて再試行します。",
    ]);
  });

  test("says that a refusal is not tried again any more", () => {
    expect(
      linesOf({
        ...resolved,
        state: "failed",
        reason: "rejected",
        retry: false,
      }),
    ).toEqual([
      "前の指摘のスレッド2件は GitHub が解決を受け付けませんでした。再試行は終わりました。",
    ]);
  });

  test("says that it is not known whether the threads were resolved", () => {
    expect(
      linesOf({ ...resolved, state: "failed", reason: "unknown_outcome" }),
    ).toEqual([
      "前の指摘のスレッド2件は解決できたか分かりません。時間をおいて再試行します。",
    ]);
  });

  test("says that the threads are not resolved because of a reply that was not read", () => {
    expect(
      linesOf({ ...resolved, state: "failed", reason: "unread_reply" }),
    ).toEqual([
      "前の指摘のスレッド2件は読んでいない返信があるので解決していません。",
    ]);
  });

  test("says that a rate limit is not waited out any more after the period", () => {
    expect(
      linesOf({
        ...resolved,
        state: "failed",
        reason: "rate_limited",
        retry: false,
      }),
    ).toEqual([
      "GitHub の回数の上限に達しました。前の指摘のスレッド2件の解決の再試行は終わりました。",
    ]);
  });

  test("says that a rate limit is waited out", () => {
    expect(
      linesOf({ ...resolved, state: "failed", reason: "rate_limited" }),
    ).toEqual([
      "GitHub の回数の上限に達しました。前の指摘のスレッド2件の解決は、時間をおいて再試行します。",
    ]);
  });

  test("lists the results in the order that they are given", () => {
    expect(
      linesOf(resolved, {
        ...resolved,
        count: 1,
        state: "failed",
        reason: "rejected",
      }),
    ).toEqual([
      "前の指摘のスレッドを2件解決しました。",
      "前の指摘のスレッド1件は GitHub が解決を受け付けませんでした。時間をおいて再試行します。",
    ]);
  });
});

describe("reviewUnreadFilesNote", () => {
  test("tells how many files were not read and lists them", () => {
    expect(
      reviewUnreadFilesNote(view(null, { unreadFiles: ["a.ts", "b.ts"] })),
    ).toEqual({
      sentence:
        "このレビューは、PR で変わったファイルのうち2件の差分を読んでいません。ファクトリーが、差分を返した記録から数えました。",
      files: ["a.ts", "b.ts"],
      omitted: 0,
    });
  });

  test("lists the files up to the limit", () => {
    const files = Array.from(
      { length: UNREAD_FILES_LISTED + 3 },
      (_, index) => `f${index}.ts`,
    );

    const note = reviewUnreadFilesNote(view(null, { unreadFiles: files }));

    expect([note?.files.length, note?.omitted]).toEqual([
      UNREAD_FILES_LISTED,
      3,
    ]);
  });

  test.each([
    ["every file was read", []],
    ["the files could not be counted", null],
  ])("says nothing when %s", (_case, unreadFiles) => {
    expect(reviewUnreadFilesNote(view(null, { unreadFiles }))).toBeNull();
  });
});

describe("the words of a post that was asked for over MCP", () => {
  const asked = { requested: true, requestedEntry: "mcp" } as const;

  test("says that the request came over MCP while it waits", () => {
    expect(reviewPostFacts(view(null, asked)).lines).toEqual([
      "MCP から GitHub への投稿を受け付けました。まもなく投稿します。",
    ]);
  });

  test("says so while the review of pull requests is off", () => {
    expect(
      reviewPostFacts(view(null, { ...asked, reviewOn: false })).lines,
    ).toEqual([
      "MCP から GitHub への投稿を受け付けました。「PR のレビュー」が無効です。有効にすると投稿します。",
    ]);
  });

  test("says that it was posted later because of a request over MCP", () => {
    expect(reviewPostFacts(view({ state: "posted" }, asked)).lines).toContain(
      "MCP から依頼を受けて、あとから投稿しました。",
    );
  });

  test.each(["screen", "phone", null] as const)(
    "keeps the words of today for a request with %s",
    (requestedEntry) => {
      expect(
        reviewPostFacts(view(null, { requested: true, requestedEntry })).lines,
      ).toEqual(["GitHub への投稿を受け付けました。まもなく投稿します。"]);
    },
  );
});
