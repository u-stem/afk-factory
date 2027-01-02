import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type {
  PausedRun,
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { StartBlocks } from "@/server/application/start-blocks";
import { isCodexModel } from "@/server/domain/codex-model";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import type { UsedClis } from "@/server/domain/launch-purpose";
import {
  MAX_AUTO_RESUME_AGE_MS,
  MAX_AUTO_RESUMES_AFTER_STOP,
  type StopResumeState,
} from "@/server/domain/run";
import { usageLimitEndMs } from "@/server/domain/usage-limit";

type RecordedRateLimit = ReturnType<FactoryStatus["lastRateLimit"]>;

/**
 * 生きている一時停止の実行を返す。
 *
 * 実行が一時停止でも、タスクが一時停止でないもの(消したタスク、ほかの状態へ移ったタスク)は除く。
 * そうした実行は、再開してもタスクを進行中にできないため。
 *
 * @param deps 実行とタスクの保存先。
 * @returns 一時停止の実行。開始の古い順。
 */
export function livePausedRuns(deps: {
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): readonly PausedRun[] {
  return deps.runs
    .listPaused()
    .filter(
      (run) => deps.workItems.findById(run.workItemId)?.status === "paused",
    );
}

/**
 * 要件か設計の門で、人の承認を待っている実行の数を返す。PR の確認待ちの上限に数える。
 *
 * 承認して「再開」を押した後の実行は、もう人を待っていないので数えない。
 * 承認せずに押した「再開」は、実行が同じ理由で止め直して消すので、待ち続ける実行は数える。
 *
 * @param paused 生きている一時停止の実行(`livePausedRuns`)。
 */
export function countGateReviews(paused: readonly Run[]): number {
  return paused.filter(
    (run) =>
      GATE_DOCUMENT_NAMES.some(
        (document) => GATE_DOCUMENTS[document].reviewReason === run.pauseReason,
      ) && run.resumeRequestedAt === null,
  ).length;
}

/**
 * 利用の上限で止めた実行を、ファクトリーが自分で再開してよくなる時刻を返す。
 *
 * @param run 一時停止の実行。
 * @returns 解除の時刻(UTC のミリ秒)。利用の上限で止めた実行でないか、止めた時刻がなければ null。
 */
export function autoResumeAtMs(
  run: Pick<Run, "pauseReason" | "pausedAt" | "resumeAt">,
): number | null {
  return run.pauseReason === "usage_limit" && run.pausedAt !== null
    ? usageLimitEndMs(run.resumeAt, run.pausedAt)
    : null;
}

/**
 * 一時停止の実行を、ファクトリーが自分で再開してよくなる時刻を返す。
 *
 * 利用の上限で止めた実行は、解除の時刻(`autoResumeAtMs`)である。
 * ファクトリーが止まって一時停止にした実行は、止めた時刻である。待たずに、止めた直後から再開してよい。
 * ただし、次のどちらかの実行は、再開してよくならない。
 * - ファクトリーが自分で再開した回数が、上限(`MAX_AUTO_RESUMES_AFTER_STOP`)に達した
 * - 一時停止にしてから、長さの上限(`MAX_AUTO_RESUME_AGE_MS`)を過ぎたか、止めた時刻が分からない
 * 前者は、再開するたびにサーバーが止まる実行や、終わりを書けないことが続く実行が、止まっては再開する繰り返しに入らないための歯止めである。
 * 後者は、古い一時停止を、人が放っておくと決めたものかもしれないので、人に任せるためである。
 * 数えるのは、ファクトリーの再開だけである。人の「再開」は数えない。
 *
 * @param run 一時停止の実行。
 * @param now 今の時刻。止めてからの長さを測る。
 * @returns 再開してよくなる時刻(UTC のミリ秒)。自分では再開しない実行と、上限に達した実行は null。
 */
export function autoResumeReadyAtMs(run: PausedRun, now: Date): number | null {
  if (run.pauseReason !== "factory_stopped") return autoResumeAtMs(run);
  if (run.pausedAt === null) return null;
  const tooOld =
    now.getTime() - run.pausedAt.getTime() > MAX_AUTO_RESUME_AGE_MS;
  return run.autoResumes < MAX_AUTO_RESUMES_AFTER_STOP && !tooOld
    ? run.pausedAt.getTime()
    : null;
}

/**
 * ファクトリーが止まって一時停止にした実行を、ファクトリーが自分で再開するかを答える。
 *
 * 画面が、利用者に再開を求めずに自動で再開すると伝えるか、自動では再開しなかったと伝えるかを決めるのに使う。
 * 自動進行が切れていれば、`none` である。利用者が「再開」を押した後も、利用者の再開を待っているので、`none` である。
 * 利用の上限の一時停止は、解除の時刻の文で伝えるので、ここでは `none` である。
 *
 * @param run 一時停止の実行。
 * @param autoRun 自動進行が入っているか。
 * @param now 今の時刻。
 */
export function stopResumeOf(
  run: PausedRun,
  autoRun: boolean,
  now: Date,
): StopResumeState {
  if (
    !autoRun ||
    run.pauseReason !== "factory_stopped" ||
    run.resumeRequestedAt !== null
  ) {
    return "none";
  }
  return autoResumeReadyAtMs(run, now) === null ? "gave_up" : "will_resume";
}

/** ファクトリーが止まった一時停止の、自分で再開するかを、実行の ID ごとに読む関数。当てはまらない実行は入らない(`none`)。 */
export type StopResumes = () => ReadonlyMap<string, StopResumeState>;

/**
 * ファクトリーが止まった一時停止の、自分で再開するかを読む関数を作る。
 *
 * 画面と CLI と MCP が、利用者に再開を求めずに自動で再開すると伝えるか、自動では再開しなかったと伝えるかを決めるのに使う(`stopResumeOf`)。
 * 読むたびに、一時停止の実行と、自動進行の設定と、今の時刻を読み直す。
 *
 * 着手できない印(`blocks`)のあるタスクは、含めない(`none` と同じ)。着手は、印が外れるまで、そのタスクを再開しない(`stay-awake.ts` と同じ)。
 * ファクトリーは、諦めたのではなく、条件が解けるのを待っている。理由は、印の文が、行と知らせの帯で、先に伝える。
 *
 * @param deps 実行と設定の保存先と、着手できない印と、時計。
 * @returns 呼ぶたびに、`will_resume` か `gave_up` の実行を、その ID から引ける形で返す関数。
 */
export function createStopResumes(deps: {
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly blocks: Pick<StartBlocks, "reasonOf">;
  readonly clock: Clock;
}): StopResumes {
  return () => {
    const { autoRun } = deps.settings.get();
    const now = deps.clock.now();
    return new Map(
      deps.runs.listPaused().flatMap((run) => {
        if (deps.blocks.reasonOf(run.workItemId) !== undefined) return [];
        const state = stopResumeOf(run, autoRun, now);
        return state === "none" ? [] : [[run.id, state] as const];
      }),
    );
  };
}

/**
 * 一時停止の実行を、この Mac の前で誰かが何かをしなくても、ファクトリーが再開するかを答える。
 *
 * 再開するのは、利用者が「再開」を押した実行と、利用の上限が解けたら自分で再開する実行(`autoResumeAtMs`)と、ファクトリーが止まって一時停止にして、自分で再開できる回数と長さの内にある実行(`autoResumeReadyAtMs`)。
 * 利用者が止めた実行と、人の判断を待つ実行(CI のファイルの変更の承認と、要件と設計の確認。`isDecisionPauseReason`)は、人か、任せたエージェントが操作するまで再開しない。
 * 時刻が過ぎたか、着手を控える理由が解けたかは見ない。待てば再開するかだけを答える。
 *
 * @param run 一時停止の実行。
 * @param now 今の時刻。ファクトリーが止まった一時停止の長さを測る。
 * @returns 人の操作なしで、待てば再開するなら true。
 */
export function resumesByItself(run: PausedRun, now: Date): boolean {
  return (
    run.resumeRequestedAt !== null || autoResumeReadyAtMs(run, now) !== null
  );
}

/**
 * 利用の上限の解除の時刻を、最後の知らせと、利用の上限で一時停止した実行から集める。
 *
 * 一時停止した実行からも集めるのは、サーバーを起こし直してメモリの知らせが消えても、解除まで着手を控えるため。
 * 利用者の一時停止でも、解除の時刻(`resumeAt`)を持つものは集める。利用の上限の一時停止を、中止して元に戻したものである。
 * 知らせは、`rejected` だけを上限とみなす。`allowed_warning` は、まだ使えるため。
 * 集めるのは、これから使う CLI の上限だけである。使わない CLI の上限は、ほかの CLI の作業を控える理由にならないため。
 * 知らせの `rejected` は、いつも claude の上限である(`createCodexUsageStatus`)。
 *
 * @param rateLimit 最後に記録した利用の上限の知らせ。なければ null。
 * @param paused 生きている一時停止の実行(`livePausedRuns`)。
 * @param clis これから始める作業が、使いうる CLI。
 * @returns 解除の時刻(UTC のミリ秒)の並び。上限に達していなければ空。
 */
export function usageLimitEndsMs(
  rateLimit: RecordedRateLimit,
  paused: readonly PausedRun[],
  clis: UsedClis,
): number[] {
  return [
    ...(clis.claude && rateLimit?.info.status === "rejected"
      ? [usageLimitEndMs(rateLimit.info.resetsAt, rateLimit.recordedAt)]
      : []),
    ...paused.flatMap((run) => {
      const cli = isCodexModel(run.lastRequestedModel) ? "codex" : "claude";
      if (!clis[cli]) return [];
      // 利用の上限の一時停止を中止して元に戻した実行は、利用者の一時停止だが、中止が残した解除の時刻を持つ。
      const end = autoResumeAtMs(run) ?? run.resumeAt?.getTime() ?? null;
      return end === null ? [] : [end];
    }),
  ];
}
