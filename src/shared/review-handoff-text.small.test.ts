import { describe, expect, test } from "bun:test";

import {
  combinations,
  expectForEvery,
} from "@tools/test-support/property.test-support";

import { FIX_REREVIEW_REFUSALS } from "@/server/domain/finding-fix-rereview";
import { HANDOFF_REFUSALS } from "@/server/domain/review-handoff";
import {
  type FixRereviewView,
  reviewHandoffLine,
  type ReviewHandoffView,
  runHandoffLine,
} from "@/shared/review-handoff-text";
import { flawOf } from "@/shared/text-flaw.test-support";

const ORIGIN = { number: 18 };

describe("reviewHandoffLine", () => {
  test("says how many findings went into which item", () => {
    expect(
      reviewHandoffLine({ outcome: "handed_off", findingCount: 3 }, ORIGIN),
    ).toBe("指摘3件を AFK-18 の修正に渡しました");
  });

  test("says that a review stopped without running the code when its findings went on", () => {
    expect(
      reviewHandoffLine({ outcome: "handed_off", findingCount: 3 }, ORIGIN, {
        stopped: true,
      }),
    ).toBe(
      "レビューはコードを動かさずに止まりましたが、指摘3件を AFK-18 の修正に渡しました",
    );
  });

  test("gives no line for a review that was not decided", () => {
    expect(reviewHandoffLine(null, ORIGIN)).toBeNull();
  });

  test.each(["no_findings", "before_handoff"] as const)(
    "gives no line when the reason is %s",
    (outcome) => {
      expect(
        reviewHandoffLine({ outcome, findingCount: 2 }, ORIGIN),
      ).toBeNull();
    },
  );

  test("gives no line when the report had no findings", () => {
    expect(
      reviewHandoffLine({ outcome: "setting_off", findingCount: 0 }, ORIGIN),
    ).toBeNull();
  });

  test.each<[ReviewHandoffView["outcome"], string]>([
    [
      "incomplete_report",
      "指摘2件は最後まで終えたレビューのものではないので渡していません",
    ],
    [
      "setting_off",
      "指摘2件は「指摘の自動修正」が無効だったので渡していません",
    ],
    [
      "review_closed",
      "指摘2件はレビューが完了か中止になっていたので渡していません",
    ],
    [
      "not_factory_pull_request",
      "指摘2件はファクトリーが作った PR のレビューではないので渡していません",
    ],
    [
      "origin_unverified",
      "指摘2件は PR のリポジトリを GitHub の ID で確認できなかったので渡していません",
    ],
    [
      "not_current_pull_request",
      "指摘2件は AFK-18 の今の PR のレビューではなかったので渡していません",
    ],
    [
      "read_only_review",
      "指摘2件は読むだけのレビューのものなので渡していません。PR のラベルを付け直すと、もう一度レビューします",
    ],
    [
      "untrusted_chain",
      "指摘2件はほかの人の文が混ざっているおそれがあるので渡していません。PR のラベルを付け直すと、もう一度レビューします",
    ],
    ["post_discarded", "指摘2件は下書きのレビューを破棄したので渡していません"],
    ["post_held", "指摘2件はレビューの投稿を止めたので渡していません"],
    ["mention_found", "指摘2件は通知の印が残る文を含むので渡していません"],
    [
      "local_path",
      "指摘2件はこの Mac のパスかユーザー名を含むので渡していません",
    ],
    ["leak_found", "指摘2件は秘密の値を含むので渡していません"],
    [
      "window_expired",
      "指摘2件はレビューが終わってから3日を過ぎたので渡していません",
    ],
    [
      "origin_not_in_review",
      "指摘2件は AFK-18 が完了か中止か失敗になったので渡していません",
    ],
    [
      "pull_request_unreadable",
      "指摘2件は PR を GitHub から読めなかったので渡していません",
    ],
    ["pull_request_closed", "指摘2件は PR が閉じられていたので渡していません"],
    ["label_missing", "指摘2件は PR のラベルが外されていたので渡していません"],
    [
      "label_not_yours",
      "指摘2件は PR のラベルを付けたのが利用者でなかったので渡していません",
    ],
    [
      "head_moved",
      "指摘2件は PR の先頭がレビューしたコミットから動いていたので渡していません",
    ],
    [
      "head_unknown",
      "指摘2件はファクトリーが最後に push したコミットの記録がなかったので渡していません",
    ],
    [
      "minor_only",
      "指摘2件は再レビューに MUST の指摘がないので、修正には渡さず確認を待っています",
    ],
    [
      "questions_only",
      "指摘2件は再レビューに質問しかないので、修正には渡さず確認を待っています",
    ],
    [
      "limit_reached",
      "この PR の自動の修正は上限に達したので残りの指摘2件は渡していません",
    ],
  ])("writes the reason %s in one sentence", (outcome, expected) => {
    expect(reviewHandoffLine({ outcome, findingCount: 2 }, ORIGIN)).toBe(
      expected,
    );
  });

  test("has a sentence for every reason that the server records, except the two that say nothing", () => {
    const silent = HANDOFF_REFUSALS.filter(
      (outcome) =>
        reviewHandoffLine({ outcome, findingCount: 1 }, ORIGIN) === null,
    );

    expect(silent).toEqual(["no_findings", "before_handoff"]);
  });
});

describe("reviewHandoffLine after a fix", () => {
  const HANDED: ReviewHandoffView = { outcome: "handed_off", findingCount: 3 };

  test("goes on to say that the re-review was skipped", () => {
    expect(
      reviewHandoffLine({ outcome: "handed_off", findingCount: 2 }, ORIGIN, {
        fixRereview: { outcome: "nits_fixed", reviewOff: false, waiting: null },
      }),
    ).toBe(
      `指摘2件を AFK-${ORIGIN.number} の修正に渡しました。軽い直しだけだったので修正の後の再レビューは省きました`,
    );
  });

  test("goes on to say that the re-review started", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: { outcome: "started", reviewOff: false, waiting: null },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正の後にもう一度レビューを始めました",
    );
  });

  test("says that the re-review waits", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: { outcome: "pending", reviewOff: false, waiting: null },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正が push されました。もう一度レビューするのを待っています",
    );
  });

  test("says that the re-review waits for the person who put the label on to be verified", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: {
          outcome: "pending",
          reviewOff: false,
          waiting: "label_unverified",
        },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正が push されました。ラベルを付けた人を確認できるまでもう一度レビューするのを待っています",
    );
  });

  test("says that the re-review waits for the approval and the auto-merge to be read", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: {
          outcome: "pending",
          reviewOff: false,
          waiting: "state_unreadable",
        },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正が push されました。PR の承認と自動マージを読めるまでもう一度レビューするのを待っています",
    );
  });

  test("says that the pull request review is off before the reason of the wait", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: {
          outcome: "pending",
          reviewOff: true,
          waiting: "label_unverified",
        },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正が push されましたが、「PR のレビュー」が無効なのでもう一度レビューしていません",
    );
  });

  test("says that the re-review does not start while the pull request review is off", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: { outcome: "pending", reviewOff: true, waiting: null },
      }),
    ).toBe(
      "指摘3件を AFK-18 の修正に渡しました。修正が push されましたが、「PR のレビュー」が無効なのでもう一度レビューしていません",
    );
  });

  test.each<[FixRereviewView["outcome"], string]>([
    [
      "setting_off",
      "「指摘の自動修正」が無効だったので修正の後の再レビューは始めていません",
    ],
    [
      "review_closed",
      "レビューが完了か中止になっていたので修正の後の再レビューは始めていません",
    ],
    [
      "review_superseded",
      "このレビューより新しいレビューがあるので修正の後の再レビューは始めていません",
    ],
    [
      "origin_ended",
      "AFK-18 が完了か中止か失敗になったので修正の後の再レビューは始めていません",
    ],
    [
      "window_expired",
      "修正が終わってから3日を過ぎたので修正の後の再レビューは始めていません",
    ],
    [
      "pull_request_unreadable",
      "PR を GitHub から読めなかったので修正の後の再レビューは始めていません",
    ],
    [
      "pull_request_closed",
      "PR が閉じられていたので修正の後の再レビューは始めていません",
    ],
    [
      "label_missing",
      "PR のラベルが外されていたので修正の後の再レビューは始めていません",
    ],
    [
      "label_not_yours",
      "PR のラベルを付けたのが利用者でなかったので修正の後の再レビューは始めていません",
    ],
    [
      "head_moved",
      "PR の先頭が修正の push したコミットから動いていたので修正の後の再レビューは始めていません",
    ],
    ["approved", "PR が承認済みだったので修正の後の再レビューは始めていません"],
    [
      "auto_merge",
      "PR に自動マージが設定されていたので修正の後の再レビューは始めていません",
    ],
  ])("writes the reason %s in one sentence", (outcome, expected) => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: { outcome, reviewOff: false, waiting: null },
      }),
    ).toBe(`指摘3件を AFK-18 の修正に渡しました。${expected}`);
  });

  test("says nothing more for a hand-off from before the feature", () => {
    expect(
      reviewHandoffLine(HANDED, ORIGIN, {
        fixRereview: {
          outcome: "before_fix_rereview",
          reviewOff: false,
          waiting: null,
        },
      }),
    ).toBe("指摘3件を AFK-18 の修正に渡しました");
  });

  test("has a sentence for every reason that the server records, except the one that says nothing", () => {
    const silent = FIX_REREVIEW_REFUSALS.filter(
      (outcome) =>
        reviewHandoffLine(HANDED, ORIGIN, {
          fixRereview: { outcome, reviewOff: false, waiting: null },
        }) === "指摘3件を AFK-18 の修正に渡しました",
    );

    expect(silent).toEqual(["before_fix_rereview"]);
  });

  test("says that the re-review after a fix found nothing", () => {
    expect(
      reviewHandoffLine({ outcome: "no_findings", findingCount: 0 }, ORIGIN, {
        afterFix: true,
      }),
    ).toBe("修正の後の再レビューで指摘はありませんでした");
  });

  test("says nothing for a review that found nothing and did not follow a fix", () => {
    expect(
      reviewHandoffLine({ outcome: "no_findings", findingCount: 0 }, ORIGIN, {
        afterFix: false,
      }),
    ).toBeNull();
  });

  test("says the reason of a re-review after a fix that did not hand off its findings", () => {
    expect(
      reviewHandoffLine({ outcome: "limit_reached", findingCount: 2 }, ORIGIN, {
        afterFix: true,
      }),
    ).toBe(
      "この PR の自動の修正は上限に達したので残りの指摘2件は渡していません",
    );
  });

  test("leaves the line out for a run with no decision even when a state is given", () => {
    expect(
      reviewHandoffLine(null, ORIGIN, {
        fixRereview: { outcome: "started", reviewOff: false, waiting: null },
      }),
    ).toBeNull();
  });
});

describe("runHandoffLine", () => {
  const HANDED: ReviewHandoffView = { outcome: "handed_off", findingCount: 3 };

  test("says that the review stopped when its report stopped", () => {
    expect(
      runHandoffLine(
        {
          handoff: HANDED,
          fixRereview: null,
          reviewPost: null,
          reviewReport: { outcome: "stopped" },
        },
        ORIGIN,
      ),
    ).toBe(
      "レビューはコードを動かさずに止まりましたが、指摘3件を AFK-18 の修正に渡しました",
    );
  });

  test("reads a review after the fix from the trigger of the post", () => {
    expect(
      runHandoffLine(
        {
          handoff: { outcome: "no_findings", findingCount: 0 },
          fixRereview: null,
          reviewPost: { trigger: "fix" },
          reviewReport: { outcome: "reviewed" },
        },
        ORIGIN,
      ),
    ).toBe("修正の後の再レビューで指摘はありませんでした");
  });

  test("does not say that the review stopped when the report cannot be read", () => {
    expect(
      runHandoffLine(
        {
          handoff: HANDED,
          fixRereview: null,
          reviewPost: null,
          reviewReport: null,
        },
        ORIGIN,
      ),
    ).toBe("指摘3件を AFK-18 の修正に渡しました");
  });
});

describe("the line of every hand-over", () => {
  const HANDOFFS = combinations({
    outcome: ["handed_off", ...HANDOFF_REFUSALS],
    findingCount: [0, 1, 3],
    rereview: [
      null,
      "started",
      "nits_fixed",
      "pending",
      ...FIX_REREVIEW_REFUSALS,
    ],
    waiting: [null, "label_unverified", "state_unreadable"],
    reviewOff: [false, true],
    afterFix: [false, true],
    stopped: [false, true],
  });

  // 画面と CLI が、後ろに続ける文と句点を決める。
  test("joins its sentences, without a full stop at the end", () => {
    expectForEvery(HANDOFFS, (given) => {
      const line = reviewHandoffLine(
        { outcome: given.outcome, findingCount: given.findingCount },
        ORIGIN,
        {
          fixRereview:
            given.rereview === null
              ? null
              : {
                  outcome: given.rereview,
                  waiting: given.waiting,
                  reviewOff: given.reviewOff,
                },
          afterFix: given.afterFix,
          stopped: given.stopped,
        },
      );
      if (line === null) return undefined;
      return flawOf(line) ?? (line.endsWith("。") ? line : undefined);
    });
  });
});
