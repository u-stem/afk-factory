import { describe, expect, test } from "bun:test";

import type { ReplyPost } from "@/shared/api-types";
import { replyPostLine } from "@/shared/reply-post-text";

const URL = "https://github.com/acme/web/pull/7#discussion_r1";

function post(overrides: Partial<ReplyPost>): ReplyPost {
  return {
    state: "posted",
    reason: null,
    url: null,
    retry: false,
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
    ["comment_workflow", "コメントで動くワークフローがあるため"],
    ["workflow_unreadable", "ワークフローを読めなかったため"],
  ] as const)("says why only the frame was posted (%s)", (reason, because) => {
    expect(
      replyPostLine(post({ state: "posted_frame_only", reason, url: URL })),
    ).toEqual({
      text: `GitHub には枠だけ返信しました（${because}）`,
      link: URL,
    });
  });

  test.each([
    ["url", "本文に、このリポジトリの外を指す URL があるため"],
    ["local_path", "本文に、この Mac のパスかユーザー名があるため"],
    ["copied_text", "本文が、画面で打った依頼の文を写しているため"],
    ["leak_found", "本文から、秘密の値らしきものが見つかったため"],
    ["leak_scan_failed", "秘密の値の走査を終えられなかったため"],
  ] as const)("says why the reply was held (%s)", (reason, because) => {
    expect(replyPostLine(post({ state: "held", reason }))).toEqual({
      text: `GitHub への返信を止めました（${because}）`,
      link: null,
    });
  });

  test.each([
    ["pull_request_closed", "PR が閉じられたため"],
    [
      "head_changed",
      "PR の先頭が、ファクトリーが最後に push したコミットと違うため",
    ],
    ["pull_request_merged", "PR がマージされたため"],
    ["pull_request_unreadable", "GitHub から PR を読めなかったため"],
    ["no_thread", "返信先のスレッドが分からないため"],
    ["no_pushed_commit", "この実行が push したコミットがないため"],
    [
      "newer_push",
      "この実行の後に、ファクトリーが push したので、「PR は変わっていません」と言えないため",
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
    ).toBe("GitHub が返信を受け付けませんでした。間を空けて、試し直します");
  });

  test("says that the tries are over after the last refusal", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "rejected", retry: false }))
        .text,
    ).toBe("GitHub が返信を受け付けませんでした。試し直しは終わりました");
  });

  test("says that it will try again after a rate limit, even at the last attempt", () => {
    expect(
      replyPostLine(
        post({ state: "failed", reason: "rate_limited", retry: false }),
      ).text,
    ).toBe("GitHub の回数の上限に当たりました。間を空けて、試し直します");
  });

  test("says that it does not know whether the reply was posted", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "unknown_outcome" })).text,
    ).toBe("GitHub に返信できたか分かりません。書き直しません");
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
      text: "GitHub に、失敗の知らせを書きました",
      link: URL,
    });
  });

  test("says why no notice was posted", () => {
    expect(
      replyPostLine(
        post({ state: "skipped", reason: "pull_request_closed" }),
        "notice",
      ).text,
    ).toBe("GitHub に、失敗の知らせを書いていません（PR が閉じられたため）");
  });

  test("says that it does not know whether the notice was posted", () => {
    expect(
      replyPostLine(
        post({ state: "failed", reason: "unknown_outcome" }),
        "notice",
      ).text,
    ).toBe("GitHub に、失敗の知らせを書けたか分かりません。書き直しません");
  });

  test("says that it will try the notice again after a rate limit", () => {
    expect(
      replyPostLine(post({ state: "failed", reason: "rate_limited" }), "notice")
        .text,
    ).toBe(
      "GitHub の回数の上限に当たりました。間を空けて、失敗の知らせを試し直します",
    );
  });

  test("says that the notice is being posted", () => {
    expect(replyPostLine(post({ state: "posting" }), "notice").text).toBe(
      "GitHub に、失敗の知らせを書いています",
    );
  });

  test.each([
    [
      true,
      "GitHub が失敗の知らせを受け付けませんでした。間を空けて、試し直します",
    ],
    [
      false,
      "GitHub が失敗の知らせを受け付けませんでした。試し直しは終わりました",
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
    ).toBe("GitHub に、失敗の知らせを書いていません（PR がマージされたため）");
  });

  test("answers a state that a notice never has in the words of a reply", () => {
    expect([
      replyPostLine(
        post({ state: "posted_frame_only", reason: "comment_workflow" }),
        "notice",
      ).text,
      replyPostLine(post({ state: "held", reason: "url" }), "notice").text,
    ]).toEqual([
      "GitHub には枠だけ返信しました（コメントで動くワークフローがあるため）",
      "GitHub への返信を止めました（本文に、このリポジトリの外を指す URL があるため）",
    ]);
  });
});
