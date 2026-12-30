import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { factory, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { renderStatus } from "@/cli/render/factory";
import { listAttention } from "@/server/application/attention";
import type { StartIdleReason } from "@/server/application/start-state";
import { IDLE_REASONS } from "@/shared/idle-reasons.test-support";
import { idleStatus } from "@/shared/idle-status";

// `afktory status` は、着手しない理由が人の出番にあるかを、鍵(`idle:<理由>`)を作って探す。
// 鍵はサーバーの `listAttention` が作る。2つが食い違わないことを、ここで確かめる(テストはどの層も import できる)。
// 理由を足すと、理由の一覧(`IDLE_REASONS`)が型検査で落ちる。

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

// 着手しなかった理由だけを渡した、サーバーの人の出番。
function serverAttention(reason: StartIdleReason) {
  return listAttention({
    idleReason: reason,
    inReviewCount: 3,
    awaitingInputCount: 0,
    gateReviewCount: 0,
    inputRequests: [],
    pausedRuns: [],
    stopResumes: new Map(),
    recentlyFinished: [],
    failedRevisions: [],
    answeredRevisions: [],
    pausedIntakes: [],
    heldReplies: [],
    conflictingPullRequests: [],
    failedCis: [],
    reportedRuns: [],
    issueChanges: [],
    mergeProblems: [],
    scheduledChecks: [],
    surge: null,
    newPhones: [],
    stops: { findByRunId: () => undefined },
    workItems: { findById: () => undefined, lastStatusChange: () => undefined },
  });
}

describe("the key of an idle reason in the status of the CLI", () => {
  test.each(IDLE_REASONS)(
    "%s is the one the server gives to the attention",
    (reason) => {
      const base = factory({ idleReason: reason, inReviewCount: 3 });
      const state = {
        ...base,
        settings: { ...base.settings, autoRun: true },
        attention: serverAttention(reason),
      };
      const text = idleStatus(toSafe(state), NOW, TIME_ZONE)?.text;
      // 人の出番にあれば、同じことを繰り返さない。なければ、状態の行に文を出す。
      const expected = text !== undefined && state.attention.length === 0;
      const stateLine = renderStatus(toSafe(state), PLAIN)[2] ?? "";

      expect(text !== undefined && stateLine.includes(text)).toBe(expected);
    },
  );
});
