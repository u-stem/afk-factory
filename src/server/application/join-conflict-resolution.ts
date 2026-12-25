import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { Run } from "@/server/application/ports/run-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import {
  pullRequestResolutionFacts,
  type PullRequestResolutionFactsDeps,
} from "@/server/application/queue-auto-conflict-resolution";
import type { RunStop } from "@/server/application/run-control";
import { judgeAutoResolution } from "@/server/domain/auto-resolution";
import {
  asksToResolveConflict,
  type ChangeRequest,
  needsBaseForCi,
} from "@/server/domain/change-request";
import type { WorkItemKind } from "@/server/domain/work-item";

/** GitHub から読んだ、開いている PR の状態。 */
export type OpenPullRequestStatus = Extract<
  PullRequestStatus,
  { readonly state: "open" }
>;

/**
 * 衝突の解消を頼まない修正の実行に、衝突の解消も載せてよいかを決め、よければ、決めるのに読んだ PR の状態を返す。
 *
 * `run` は修正の実行、`head` は準備の fetch で得た、PR のブランチの先頭。
 * `known` は、呼ぶ側が既に読んだ PR の状態で、あれば読み直さない。
 *
 * @param stop 止める合図。GitHub を読んだ後に確かめる。
 * @returns 載せてよければ、読んだ PR の状態。載せなければ undefined。
 */
export type JoinableStatus = (
  stop: Pick<RunStop, "check">,
  input: {
    readonly run: Pick<Run, "id" | "repository">;
    readonly itemKind: WorkItemKind;
    readonly originRunId: string;
    readonly prNumber: number;
    readonly head: string;
    readonly known: OpenPullRequestStatus | undefined;
  },
) => Promise<OpenPullRequestStatus | undefined>;

/**
 * 修正の実行に、衝突の解消も載せてよいかを決める関数を作る。
 *
 * 載せてよいのは、ファクトリーが自分で衝突の解消を並べてよいとき(`judgeAutoResolution`)と同じである。
 * 実行はもう始まっているので、着手の直前の状態(確認待ちで、並んでいる依頼がない)として決める。
 * 待つ間に、先頭、承認、衝突の有無は変わるので、並べるときではなく、実行の準備で呼ぶ。
 * 自動進行が切れていれば、GitHub を読まない。
 * 当てはまらないときも、PR の状態を読めないときも、失敗にしない。人の依頼は、載せなくても進められるため。
 *
 * @param deps 保存先、設定、GitHub、衝突の印の置き場、レビューを待つかを答える関数。
 * @returns 修正の実行の準備が、PR のブランチの先頭を確かめた後に呼ぶ関数。
 */
export function createJoinableStatus(
  deps: PullRequestResolutionFactsDeps & {
    readonly settings: Pick<FactorySettingsRepository, "get">;
    readonly pullRequests: Pick<PullRequestHost, "state">;
    readonly pullRequestConflicts: Pick<PullRequestConflicts, "has">;
  },
): JoinableStatus {
  return async (
    stop,
    { run, itemKind, originRunId, prNumber, head, known },
  ) => {
    if (!deps.settings.get().autoRun) return undefined;
    const status =
      known ?? (await deps.pullRequests.state(run.repository, prNumber));
    stop.check();
    const origin = deps.runs.findById(originRunId);
    if (status?.state !== "open" || origin === undefined) return undefined;
    const verdict = judgeAutoResolution({
      // GitHub が計算を終えていなければ、PR の取り込みが前に付けた印を使う(`markConflict` と同じ)。
      conflicting:
        status.mergeable === "unknown"
          ? deps.pullRequestConflicts.has(originRunId)
          : status.mergeable === "conflicting",
      item: { status: "in_review", kind: itemKind },
      // 読む間に切られたかもしれないので、読み直す。
      autoRun: deps.settings.get().autoRun,
      queued: false,
      // 取り込む相手は、GitHub が答えた先頭ではなく、fetch で得た先頭である。
      ...pullRequestResolutionFacts(
        deps,
        origin,
        { ...status, headSha: head },
        run.id,
      ),
    });
    return verdict.ok ? status : undefined;
  };
}

/**
 * 修正の実行が、頼まれていない衝突の解消を載せているかを答える。
 *
 * 衝突の解消の中身を持つ依頼は、解消を頼まれているので、当たらない。
 * 落ちた CI の修正のために取り込んだ実行(`mergedForCi`)も、当たらない。取り込みが、直しの一部だからである。
 * 載せた解消は、依頼の中身に足さない。人の依頼の数え方、GitHub への返信、通知を変えないためである。
 *
 * @param resolution 準備で決まった、マージの材料。取り込んでいなければ null。
 * @param request 実行を始めた修正依頼。
 */
export function isJoinedResolution(
  resolution: { readonly headSha: string } | null,
  request: Pick<ChangeRequest, "entries">,
): boolean {
  return (
    resolution !== null &&
    !asksToResolveConflict(request.entries) &&
    !mergedForCi(resolution, request)
  );
}

/**
 * 修正の実行が、落ちた CI の修正のために、既定のブランチを取り込んだかを答える。
 *
 * 衝突の解消も頼まれた依頼でも、CI の修正が取り込みを要るなら、真である。
 *
 * @param resolution 準備で決まった、マージの材料。取り込んでいなければ null。
 * @param request 実行を始めた修正依頼。
 */
export function mergedForCi(
  resolution: { readonly headSha: string } | null,
  request: Pick<ChangeRequest, "entries">,
): boolean {
  return (
    resolution !== null && needsBaseForCi(request.entries, resolution.headSha)
  );
}
