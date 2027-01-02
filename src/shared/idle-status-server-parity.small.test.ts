import { describe, expect, test } from "bun:test";

import {
  classifyIdleReason,
  type StartIdleReason,
} from "@/server/application/start-state";
import { IDLE_REASONS } from "@/shared/idle-reasons.test-support";
import {
  idleStatus,
  type IdleStatusSource,
  type StatusTone,
} from "@/shared/idle-status";

// サーバーは `shared` を import できないので、着手しなかった理由の重さを、画面の `idleStatus` が別に持っている。
// 2つが食い違わないことを、ここで確かめる(テストはどの層も import できる)。
// 理由を足すと、理由の一覧(`IDLE_REASONS`)が型検査で落ちる。足した理由の重さは、サーバーの振り分けと比べられる。

// サーバーの振り分けから、画面が出すはずの重さ。画面が何も出さないのは null。
function impliedTone(reason: StartIdleReason): StatusTone | null {
  switch (classifyIdleReason(reason).resolution) {
    case "itself":
      return "waiting";
    case "person":
      return "action";
    case "none":
      return null;
  }
}

// 画面が、サーバーの振り分けと違ってよい理由。ここに書いたものだけが、違ってよい。
const SCREEN_DIFFERS: Partial<Record<StartIdleReason, StatusTone | null>> = {
  // サーバーは、時間が経つか、人が別の場所から PR を取り込むと解けるので `itself` にする。
  // 画面は、人の確認を待つので `action` にする(`idleStatus` の注記)。
  review_backlog: "action",
  // ログインの問題は、ログインの行と人の出番に出る。着手しない理由の文は出さない。
  not_logged_in: null,
  login_expired: null,
  codex_not_logged_in: null,
  // サーバーは、実行が動いている間だけの理由なので `none` にする(スリープの防ぎ方を `busy` と揃える)。
  // 画面は、着手待ちのタスクが始まらない理由を伝えるため、時間が経てば解ける `waiting` で出す。
  update_pending: "waiting",
};

function source(reason: StartIdleReason): IdleStatusSource {
  return {
    settings: { autoRun: true },
    idleReason: reason,
    inReviewCount: 3,
    awaitingInputCount: 0,
    gateReviewCount: 0,
    usageLimitEndsAt: null,
    usage: null,
    usageBlockingWindow: null,
    update: { kind: "not-service" },
  };
}

describe("the tone of an idle reason", () => {
  test.each(IDLE_REASONS)(
    "%s is the one the server's classification implies",
    (reason) => {
      const expected =
        reason in SCREEN_DIFFERS
          ? (SCREEN_DIFFERS[reason] ?? null)
          : impliedTone(reason);
      expect(idleStatus(source(reason), new Date(0))?.tone ?? null).toBe(
        expected,
      );
    },
  );
});
