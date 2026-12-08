import type { Clock } from "@/server/application/ports/clock";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 人が承認する設定の中身。案の `prTemplate` と `protectedPaths` は、案のまま使うので送らない。 */
export type DraftApprovalInput = {
  /** 画面が見せた案の版。 */
  readonly version: number;
  readonly setup: readonly string[];
  readonly checks: readonly { readonly name: string; readonly run: string }[];
  /** 案の `CLAUDE.md` を足すか。 */
  readonly claudeMd: boolean;
};

/**
 * 承認の結果。
 *
 * `not_found` は項目か実行がないこと。`stale` は、見せた版が今のものと違うか、実行が設定の案の承認を待っていないこと。
 * `no_claude_md` は、案が持たない `CLAUDE.md` を足すと言われたこと。見せていないものを足させないため断る。
 */
type ApproveDraftResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "stale" | "no_claude_md";
    };

export type ApproveDraft = (
  workItemId: string,
  runId: string,
  input: DraftApprovalInput,
) => ApproveDraftResult;

/**
 * 人が、初期設定の実行の設定の案(直したものを含む)を承認するユースケースを作る。
 *
 * 項目か実行がなければ受けない(`not_found`)。
 * 作業項目が一時停止で、実行が設定の案の承認を待っていて(`draft_approval`)、見せた版が今の版と同じときだけ受ける。違えば受けない(`stale`)。
 * 検証が通らずに戻った実行は、版が上がっているので、前の版の画面からの承認は受けない。
 * 案が `CLAUDE.md` を持たないのに足すと言われたら受けない(`no_claude_md`)。
 * 案の `prTemplate` と `protectedPaths` は、案のまま使う。人が直せるのは、コマンドと `CLAUDE.md` を足すかだけである。
 * 受けたら、1つのトランザクションで、承認(版と設定と `CLAUDE.md` を足すか)を実行に書き、「再開」を押した時刻を書き(押してあれば残す)、
 * 状態の履歴に理由 `draft_approved` で残す(状態は一時停止のまま)。書いた後に、着手を確かめさせる(`onMayStart`)。
 * 同じ版に、承認し直せる。実行が再開するまでは、最後の承認が効く。
 * 承認の中身の形(コマンドの文字、件数、検証の名前の重なり)は、presentation が確かめてから呼ぶ。
 *
 * @param deps 作業項目と実行の保存先、時刻の ports、着手を確かめさせる関数。
 * @returns 作業項目と実行の ID、承認の中身を受け取り、結果を返す関数。
 */
export function createApproveDraft(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApproveDraft {
  return (workItemId, runId, input) => {
    const item = deps.workItems.findById(workItemId);
    const run = deps.runs.findById(runId);
    if (item === undefined || run?.workItemId !== workItemId) {
      return { ok: false, reason: "not_found" };
    }
    const { setupDraft } = run;
    if (
      item.status !== "paused" ||
      run.result !== "paused" ||
      run.pauseReason !== "draft_approval" ||
      setupDraft === null ||
      input.version !== run.setupVersion
    ) {
      return { ok: false, reason: "stale" };
    }
    if (input.claudeMd && setupDraft.claudeMd === null) {
      return { ok: false, reason: "no_claude_md" };
    }
    const now = deps.clock.now();
    // 状態は一時停止のまま、履歴の1行と実行の変更を、1つのトランザクションで書く。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: "draft_approved",
      runId: run.id,
      run: {
        setupApproval: {
          version: run.setupVersion,
          config: {
            setup: input.setup,
            checks: input.checks,
            prTemplate: setupDraft.prTemplate,
            protectedPaths: setupDraft.protectedPaths,
          },
          claudeMd: input.claudeMd,
        },
        resumeRequestedAt: run.resumeRequestedAt ?? now,
      },
    });
    if (!written) return { ok: false, reason: "stale" };
    deps.onMayStart();
    return { ok: true };
  };
}
