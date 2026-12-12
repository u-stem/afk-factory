import { describe, expect, test } from "bun:test";

import { HANDOFF_REFUSALS } from "@/server/domain/review-handoff";
import {
  reviewHandoffLine,
  type ReviewHandoffView,
} from "@/shared/review-handoff-text";

const ORIGIN = { number: 18 };

describe("reviewHandoffLine", () => {
  test("says how many findings went into which item", () => {
    expect(
      reviewHandoffLine({ outcome: "handed_off", findingCount: 3 }, ORIGIN),
    ).toBe("指摘 3 件を #18 の修正に渡しました");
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
      "指摘 2 件は最後まで終えたレビューのものではないので渡していません",
    ],
    [
      "setting_off",
      "指摘 2 件は「指摘の自動修正」が切れていたので渡していません",
    ],
    [
      "review_closed",
      "指摘 2 件はレビューが完了か中止になっていたので渡していません",
    ],
    [
      "not_factory_pull_request",
      "指摘 2 件はファクトリーが作った PR のレビューではないので渡していません",
    ],
    [
      "origin_unverified",
      "指摘 2 件は PR のリポジトリを GitHub の ID で確かめられなかったので渡していません",
    ],
    [
      "not_current_pull_request",
      "指摘 2 件は #18 の今の PR のレビューではなかったので渡していません",
    ],
    [
      "untrusted_chain",
      "指摘 2 件はコードを動かさないレビューか、ほかの人の返信を受けたレビューのものなので渡していません",
    ],
    ["post_discarded", "指摘 2 件は下書きのレビューを捨てたので渡していません"],
    ["post_held", "指摘 2 件はレビューの投稿を止めたので渡していません"],
    ["mention_found", "指摘 2 件は通知の印が残る文を含むので渡していません"],
    [
      "local_path",
      "指摘 2 件はこの Mac のパスかユーザー名を含むので渡していません",
    ],
    ["leak_found", "指摘 2 件は秘密の値を含むので渡していません"],
    [
      "window_expired",
      "指摘 2 件はレビューが終わってから 3 日を過ぎたので渡していません",
    ],
    [
      "origin_not_in_review",
      "指摘 2 件は #18 が完了か中止か失敗になったので渡していません",
    ],
    [
      "pull_request_unreadable",
      "指摘 2 件は PR を GitHub から読めなかったので渡していません",
    ],
    [
      "pull_request_closed",
      "指摘 2 件は PR が閉じられていたので渡していません",
    ],
    [
      "label_missing",
      "指摘 2 件は PR のラベルが外されていたので渡していません",
    ],
    [
      "label_not_yours",
      "指摘 2 件は PR のラベルを付けたのが利用者でなかったので渡していません",
    ],
    [
      "head_moved",
      "指摘 2 件は PR の先頭がレビューした版から動いていたので渡していません",
    ],
    [
      "head_unknown",
      "指摘 2 件はファクトリーが最後に push したコミットの記録がなかったので渡していません",
    ],
    [
      "limit_reached",
      "指摘 2 件はこの PR の自動の修正が上限に達していたので渡していません",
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
