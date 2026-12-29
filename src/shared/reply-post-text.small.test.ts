import { describe, expect, test } from "bun:test";

import type { ReplyPost } from "@/shared/api-types";
import { replyPostLine, threadResolveLine } from "@/shared/reply-post-text";

const URL = "https://github.com/acme/web/pull/7#discussion_r1";

function post(overrides: Partial<ReplyPost>): ReplyPost {
  return {
    state: "posted",
    reason: null,
    url: null,
    retry: false,
    thread: null,
    ...overrides,
  };
}

describe("replyPostLine of a reply", () => {
  test("says that the reply was posted, with the link of the comment", () => {
    expect(replyPostLine(post({ url: URL }))).toEqual({
      text: "GitHub に返信しました",
      link: URL,
    });
  });

  test("says that the reply was posted, without a link when there is none", () => {
    expect(replyPostLine(post({}))).toEqual({
      text: "GitHub に返信しました",
      link: null,
    });
  });

  test.each([
    [
      "local_path",
      "本文に、短い名前に書き換えられないこの Mac のパスかユーザー名があるため",
    ],
    ["leak_found", "本文から秘密の値らしきものが見つかったため"],
    ["leak_scan_failed", "秘密の値の走査を終えられなかったため"],
  ] as const)("says why the reply was held (%s)", (reason, because) => {
    expect(replyPostLine(post({ state: "held", reason }))).toEqual({
      text: `GitHub への返信を止めました（${because}）`,
      link: null,
    });
  });

  test.each([
    ["pull_request_closed", "PR が閉じられたため"],
    ["head_changed", "PR にファクトリーの知らないコミットがあるため"],
    ["pull_request_merged", "PR がマージされたため"],
    ["pull_request_unreadable", "GitHub から PR を読めなかったため"],
    ["no_thread", "返信先のスレッドが分からないため"],
    ["no_pushed_commit", "この実行が push したコミットがないため"],
    [
      "newer_push",
      "この実行の後にファクトリーが push したので、「PR は変わっていません」と言えないため",
    ],
  ] as const)("says why no reply was posted (%s)", (reason, because) => {
    expect(replyPostLine(post({ state: "skipped", reason }))).toEqual({
      text: `GitHub に返信していません（${because}）`,
      link: null,
    });
  });

  test("says that the reply is being posted", () => {
    expect(replyPostLine(post({ state: "posting" })).text).toBe(
      "GitHub に返信しています",
    );
  });

  test("says that it will try again after a refusal", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "rejected", retry: true }))
        .text,
    ).toBe("GitHub が返信を受け付けませんでした。時間をおいて再試行します");
  });

  test("says that the tries are over after the last refusal", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "rejected", retry: false }))
        .text,
    ).toBe("GitHub が返信を受け付けませんでした。再試行は終わりました");
  });

  test("says that it will try again after a rate limit, even at the last attempt", () => {
    expect(
      replyPostLine(
        post({ state: "failed", reason: "rate_limited", retry: false }),
      ).text,
    ).toBe("GitHub の回数の上限に達しました。時間をおいて再試行します");
  });

  test("says that it does not know whether the reply was posted", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "unknown_outcome" })).text,
    ).toBe("GitHub に返信できたか分かりません。再試行はしません");
  });

  test("shows the reason as it is when the state has no sentence for it", () => {
    expect(
      replyPostLine(post({ state: "held", reason: "rejected" })).text,
    ).toBe("GitHub への返信を止めました（rejected）");
  });

  test("adds nothing when there is no reason", () => {
    expect(replyPostLine(post({ state: "held", reason: null })).text).toBe(
      "GitHub への返信を止めました",
    );
  });
});

describe("replyPostLine of a notice", () => {
  test("says that the notice was posted, with the link", () => {
    expect(replyPostLine(post({ url: URL }), "notice")).toEqual({
      text: "GitHub に失敗の知らせを投稿しました",
      link: URL,
    });
  });

  test("says why no notice was posted", () => {
    expect(
      replyPostLine(
        post({ state: "skipped", reason: "pull_request_closed" }),
        "notice",
      ).text,
    ).toBe("GitHub に失敗の知らせを投稿していません（PR が閉じられたため）");
  });

  test("says that it does not know whether the notice was posted", () => {
    expect(
      replyPostLine(
        post({ state: "failed", reason: "unknown_outcome" }),
        "notice",
      ).text,
    ).toBe("GitHub に失敗の知らせを投稿できたか分かりません。再試行はしません");
  });

  test("says that it will try the notice again after a rate limit", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "rate_limited" }), "notice")
        .text,
    ).toBe(
      "GitHub の回数の上限に達しました。時間をおいて失敗の知らせを再試行します",
    );
  });

  test("says that the notice is being posted", () => {
    expect(replyPostLine(post({ state: "posting" }), "notice").text).toBe(
      "GitHub に失敗の知らせを投稿しています",
    );
  });

  test.each([
    [
      true,
      "GitHub が失敗の知らせを受け付けませんでした。時間をおいて再試行します",
    ],
    [
      false,
      "GitHub が失敗の知らせを受け付けませんでした。再試行は終わりました",
    ],
  ])("says what happens after a refusal (retry %s)", (retry, text) => {
    expect(
      replyPostLine(
        post({ state: "failed", reason: "rejected", retry }),
        "notice",
      ).text,
    ).toBe(text);
  });

  test("does not call a merged pull request closed", () => {
    expect(
      replyPostLine(
        post({ state: "skipped", reason: "pull_request_merged" }),
        "notice",
      ).text,
    ).toBe("GitHub に失敗の知らせを投稿していません（PR がマージされたため）");
  });

  test("answers a state that a notice never has in the words of a reply", () => {
    expect(
      replyPostLine(post({ state: "held", reason: "leak_found" }), "notice")
        .text,
    ).toBe(
      "GitHub への返信を止めました（本文から秘密の値らしきものが見つかったため）",
    );
  });
});

describe("threadResolveLine", () => {
  function threadPost(thread: NonNullable<ReplyPost["thread"]>): ReplyPost {
    return post({ thread });
  }

  test("says nothing when the resolve was not tried", () => {
    expect(threadResolveLine(post({}))).toBeNull();
  });

  test("says that the thread was resolved", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "resolved", reason: null, retry: false }),
      ),
    ).toBe("スレッドを解決しました");
  });

  test("says that the thread was already resolved", () => {
    expect(
      threadResolveLine(
        threadPost({
          state: "resolved",
          reason: "already_resolved",
          retry: false,
        }),
      ),
    ).toBe("スレッドは解決済みでした");
  });

  test("says that the thread was gone", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "resolved", reason: "thread_gone", retry: false }),
      ),
    ).toBe("スレッドは消えていました");
  });

  test("says why the thread was not resolved", () => {
    expect(
      threadResolveLine(
        threadPost({
          state: "skipped",
          reason: "pull_request_closed",
          retry: false,
        }),
      ),
    ).toBe("スレッドを解決していません（PR が閉じられたため）");
  });

  test("says that the thread was left open because someone else wrote in it", () => {
    expect(
      threadResolveLine(
        threadPost({
          state: "skipped",
          reason: "thread_has_replies",
          retry: false,
        }),
      ),
    ).toBe("スレッドを解決していません（ほかの人の返信があるため）");
  });

  test("says that it will try again after a refusal", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "failed", reason: "rejected", retry: true }),
      ),
    ).toBe(
      "GitHub がスレッドの解決を受け付けませんでした。時間をおいて再試行します",
    );
  });

  test("says that the tries are over after the last refusal", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "failed", reason: "rejected", retry: false }),
      ),
    ).toBe(
      "GitHub がスレッドの解決を受け付けませんでした。再試行は終わりました",
    );
  });

  test("says that it will try again when it does not know whether the thread was resolved", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "failed", reason: "unknown_outcome", retry: true }),
      ),
    ).toBe("スレッドを解決できたか分かりません。時間をおいて再試行します");
  });

  test("says that the tries are over when the outcome stayed unknown", () => {
    expect(
      threadResolveLine(
        threadPost({
          state: "failed",
          reason: "unknown_outcome",
          retry: false,
        }),
      ),
    ).toBe("スレッドを解決できたか分かりません。再試行は終わりました");
  });

  test("says that it will try again after a rate limit, even at the last attempt", () => {
    expect(
      threadResolveLine(
        threadPost({ state: "failed", reason: "rate_limited", retry: false }),
      ),
    ).toBe(
      "GitHub の回数の上限に達しました。時間をおいてスレッドの解決を再試行します",
    );
  });
});
