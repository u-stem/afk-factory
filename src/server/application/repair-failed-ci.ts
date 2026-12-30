import { agentUnavailable } from "@/server/application/agent-availability";
import {
  ciDiagnosisPrompt,
  type CiDiagnosisSubject,
} from "@/server/application/ci-repair-prompts";
import type { CiReviewHold } from "@/server/application/ci-review-hold";
import { commentIntakeOf } from "@/server/application/comment-intake-state";
import type { CurrentCiRepair } from "@/server/application/current-ci-repair";
import type { FactoryStop } from "@/server/application/factory-stops";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { CiDiagnosisFormat } from "@/server/application/ports/ci-diagnosis-format";
import type {
  CiFix,
  CiRepair,
  CiRepairStore,
} from "@/server/application/ports/ci-repair-store";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubCiJobs } from "@/server/application/ports/github-ci-jobs";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type {
  InReviewRun,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type {
  PullRequestCi,
  SeenPullRequest,
} from "@/server/application/pull-request-ci";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { QueryBackoff } from "@/server/application/query-backoff";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import {
  type FailedCheckLog,
  reviewCiOf,
} from "@/server/application/review-ci";
import { collectFailedJobLogs } from "@/server/application/run-work-item-review-ci-logs";
import {
  diagnosis,
  judgeWithoutTools,
  type ToollessJudgementDeps,
} from "@/server/application/toolless-judgement";
import { AUTO_CI_ENTRY_BODY } from "@/server/domain/change-request";
import {
  answeredCause,
  CI_DIAGNOSIS_LIMITS,
  CI_MATERIALS_RETRY_MS,
  type CiDiagnosisAnswer,
  combinedCause,
  isFetchFailureOnly,
} from "@/server/domain/ci-failure-cause";
import {
  type CiFailureCause,
  ciFixStreak,
  ciRepairActor,
  type CiRepairGiveUp,
  type CiRepairHold,
  type CiRerunTargets,
  ciRerunTargets,
  judgeCiFix,
  judgeCiRepair,
  judgeCiRerun,
} from "@/server/domain/ci-repair";
import { ciProgress, type HeadChecks } from "@/server/domain/commit-checks";
import type { GhFailure } from "@/server/domain/gh-failure";

/** 見張りが使う、保存先とポート。 */
type Deps = ToollessJudgementDeps & {
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "listPaused" | "lastPushedSha"
  >;
  readonly currentRepair: CurrentCiRepair;
  readonly ciRepairs: Pick<
    CiRepairStore,
    | "hold"
    | "giveUp"
    | "startRerun"
    | "giveUpRerun"
    | "reopenRerun"
    | "startFix"
    | "listFixes"
    | "finishFix"
    | "releaseFix"
  >;
  /** 修正の依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  /** 取り込みが読んだ PR の値。始めてよいかを、GitHub に問い合わせ直さずに確かめるため。 */
  readonly ci: Pick<PullRequestCi, "seen">;
  readonly conflicts: Pick<PullRequestConflicts, "has">;
  /** PR の衝突が、人が動かないと解消されないか。人の出番と同じ判断(`conflictNeedsPerson`)を渡す。 */
  readonly conflictNeedsPerson: (
    workItemId: string,
    originRunId: string,
  ) => boolean;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "findQueued" | "listMarksByPullRequest"
  >;
  readonly reviewHold: CiReviewHold;
  /** 新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。 */
  readonly factoryStops: (humanWork: boolean) => readonly FactoryStop[];
  readonly ciJobs: GithubCiJobs;
  readonly jobLogs: Pick<GithubReviewPullRequests, "readJobLog">;
  readonly pullRequests: Pick<PullRequestHost, "states">;
  readonly git: Pick<
    GitWorkspace,
    "sync" | "mergeBase" | "treeDiff" | "textDiff"
  >;
  /** 複製に触る git を、ほかの git と1つずつ流す錠。 */
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  /** 回数の上限に当たったときに、問い合わせを控える時刻。PR の取り込みと同じものを渡す。 */
  readonly backoff: QueryBackoff;
  readonly format: CiDiagnosisFormat;
  /** 区切りの名前に付ける、推測できない値と、修正の依頼の ID を作る。 */
  readonly ids: IdGenerator;
  /** 判断ごとの診断の1行などを、ログに残す。CI のログの文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
};

/** CI の失敗の見張りの1回分。 */
export type RepairFailedCi = {
  /**
   * 見つけた CI の失敗を、1つずつ、始めてよいかを確かめ、原因を分け、PR に関わらなければ流し直し、PR の変更か、取り込み先との組み合わせが原因なら修正の依頼を並べる。流し直した失敗と、修正の依頼を並べた失敗は、結果を確かめる。
   *
   * @param signal 止める合図。出たら、次の失敗に進まず、動いているエージェントを止める。
   */
  round(signal: AbortSignal): Promise<void>;
};

// 判断の名前。ログの文に入る。
const LABEL = "CI diagnosis";

type PullRequestRun = InReviewRun & { readonly prNumber: number };

// 扱う失敗1つ。
type Target = { readonly run: PullRequestRun; readonly repair: CiRepair };

// 自動では直さないと決めた答え。
type GiveUpVerdict = {
  readonly cause: CiFailureCause;
  readonly reason: CiRepairGiveUp;
};

// PR に関わらない失敗なので、流し直すと決めた答え。
type RerunVerdict = {
  readonly cause: "unrelated";
  readonly rerun: CiRerunTargets;
};

// PR の変更か、取り込み先の新しい変更との組み合わせが原因なので、修正の依頼を並べると決めた答え。
type FixVerdict = {
  readonly cause: "pull_request" | "base_combination";
  readonly fix: true;
};

// 原因を分けた答え。
type Verdict = GiveUpVerdict | RerunVerdict | FixVerdict;

/**
 * 原因を分けた終わり方。
 *
 * - `verdict`: 原因を決めたか、決められないと分かった
 * - `hold`: 始めない理由に当たった
 * - `retry`: 材料を読めなかった。次の回に読み直す
 * - `later`: 失敗が今の先頭のものでなくなったか、問い合わせを控えるか、止める合図が出た。何も書かない
 */
type Outcome =
  | ({ readonly kind: "verdict" } & Verdict)
  | { readonly kind: "hold"; readonly reason: CiRepairHold }
  | { readonly kind: "retry" }
  | { readonly kind: "later" };

/**
 * 失敗ごとに、回をまたいで覚えること。鍵は `memoryKeyOf`。サーバーを起こし直すと消える。
 */
type Memory = {
  /** 材料を、続けて読めなくなった時刻(UTC のミリ秒)。 */
  readonly unreadSince: Map<string, number>;
  /** 分けたが、PR を読み直せずに、まだ書いていない原因。判断を、回ごとにやり直さないため。 */
  readonly verdicts: Map<string, Verdict>;
};

const LATER: Outcome = { kind: "later" };
const RETRY: Outcome = { kind: "retry" };
const UNREADABLE: GiveUpVerdict = {
  cause: "undecided",
  reason: "materials_unreadable",
};

// 流し直しの頼みが、GitHub に届いたかもしれない失敗。断られたとは決めず、新しい試行が現れるかを見る。
const MAYBE_SENT: readonly GhFailure[] = [
  "gh_timeout",
  "gh_network",
  "gh_unexpected",
];

/**
 * 確認待ちの PR の、CI の失敗の原因を分け、PR に関わらない失敗を1回だけ流し直し、PR の変更か、取り込み先の新しい変更との組み合わせが原因の失敗に、修正の依頼を並べるユースケースを作る。
 *
 * PR の取り込みが記録した失敗(`detected` と `rerun`)のうち、確認待ちのタスクの、ファクトリーが作った PR のものだけを扱う。
 * 失敗ごとの流れは、次のとおり。
 * 1. 始めてよいかを確かめる(`judgeCiRepair`)。始めなければ、理由を書く。理由は、タスクの画面と、人の出番に出る
 * 2. 失敗したチェックとログを、GitHub から読む
 * 3. 依存の取得の失敗だけのジョブを、決まった形の行から見分ける(`isFetchFailureOnly`)
 * 4. 残りのジョブの原因を、道具を渡さないエージェントに、1回だけ答えさせる(`judgeWithoutTools`)
 * 5. ジョブごとの原因を1つにまとめ(`combinedCause`)、PR と記録を読み直してから、書く
 *
 * PR に関わらない失敗は、失敗したジョブを流し直す。同じ先頭のコミットには、1回だけである。
 * - 頼む直前に、失敗したジョブが、原因を分けたときと同じかを読み直す
 * - 記録(`startRerun`)は、GitHub に頼む前に書く。途中でサーバーが止まっても、2回頼まないため
 * - 通ったことは、PR の取り込みが書く。見張りは、取り込みが失敗と答えたときだけジョブを読み、また落ちたか(`judgeCiRerun`)を決める
 * - 断られたか、新しい試行が現れなければ、人に渡す
 * - また落ちたら、原因を分ける前に戻し(`reopenRerun`)、新しい失敗のログで、初めから分け直す。前の失敗に隠れていた、別の失敗のことがあるため。2回目は流し直さず、また PR に関わらなければ、人に渡す
 *
 * 人に渡した失敗も、人が CI を流し直して、また落ちれば、PR の取り込みが `detected` に戻す(`CiRepairStore.recordFailed`)。原因を、初めから分け直す。
 *
 * PR の変更か、取り込み先の新しい変更との組み合わせが原因の失敗は、修正の依頼(`auto_ci`)を並べる。直すのは、修正の実行である。
 * - 組み合わせが原因のときは、修正の実行が、既定のブランチを取り込んでから直す(`needsBaseForCi`)。並べ方は、どちらも同じである
 * - 依頼と、失敗の状態(`fixing`)は、1つのトランザクションで書く。途中でサーバーが止まっても、2回並べないため
 * - 続けて直すのは、人の依頼を挟まずに、設定の `ciFixLimit` の回数までである。数は、依頼の記録から数える(`ciFixStreak`)
 * - 結果は、依頼と実行の記録から決める(`judgeCiFix`)。取り下げたか、push せずに終わったら、人に渡す。並べ直さない
 * - 並んだままの依頼は、人が動く理由ができるか、CI がもう落ちていなければ、取り下げて、見つけた所に戻す
 *
 * 見張りは、コードを変えない。GitHub に書くのは、流し直しの頼みだけである。
 * 読み出しの一時的な失敗は、`CI_MATERIALS_RETRY_MS` の間、次の回に読み直す。過ぎれば、原因を決められないものとして人に渡す。
 * 時間は、読めない回が続く間だけ数える。始めない理由か、問い合わせの控えを挟めば、数え直す。
 * 原因を分けた後に PR を読み直せなければ、原因を覚え、次の回は読み直すだけにする。
 * 人に知らせた失敗は、原因を書くまで、その理由を残す(`hold`)。
 * 回数の上限に当たったら、結論を書かず、PR の取り込みと一緒に、問い合わせを控える。
 * 利用の上限と更新の準備で判断を断られたときは、結論を書かず、次の回に始め直す。
 * 判断は、サーバーで1つずつ流す。1つの失敗の例外は、記録して、次の失敗へ進む。
 *
 * @param deps 失敗と実行と修正依頼の保存先、PR の値の置き場、gh と git、エージェント、ログ。
 */
export function createRepairFailedCi(deps: Deps): RepairFailedCi {
  let running = false;
  const memory: Memory = { unreadSince: new Map(), verdicts: new Map() };
  return {
    async round(signal) {
      // 流す回は1つだけ。判定から立てるまでに await を挟まない。
      if (running) return;
      running = true;
      try {
        // 取り下げて戻した失敗も、この回で扱う。
        followFixes(deps);
        const targets = targetsOf(deps);
        const keys = new Set(targets.map(({ repair }) => memoryKeyOf(repair)));
        for (const entries of [memory.unreadSince, memory.verdicts]) {
          for (const key of entries.keys()) {
            if (!keys.has(key)) entries.delete(key);
          }
        }
        for (const target of targets) {
          if (signal.aborted) return;
          if (backsOff(deps)) {
            memory.unreadSince.clear();
            return;
          }
          await handleSafely(deps, target, memory, signal);
        }
      } finally {
        running = false;
      }
    },
  };
}

// 修正の依頼を並べた失敗の、結果を書く。GitHub には問い合わせない。1つの失敗の例外は、記録して、次へ進む。
function followFixes(deps: Deps): void {
  const logFailure = (error: unknown) => {
    deps.logError("Failed to follow the fixes of a failed CI", error);
  };
  let fixes: readonly CiFix[];
  try {
    fixes = deps.ciRepairs.listFixes();
  } catch (error) {
    logFailure(error);
    return;
  }
  for (const fix of fixes) {
    try {
      followFix(deps, fix);
    } catch (error) {
      logFailure(error);
    }
  }
}

function followFix(deps: Deps, fix: CiFix): void {
  const at = deps.clock.now();
  const outcome = judgeCiFix(fix.progress);
  if (outcome !== null) {
    deps.ciRepairs.finishFix(fix.id, outcome, at);
    return;
  }
  // 人の依頼かコメントが足された依頼は、取り下げない。始まった実行が、CI の修正だけを断るかを決める。
  if (fix.progress.run === null && fix.alone && isStaleFix(deps, fix)) {
    deps.ciRepairs.releaseFix(fix.id, at);
  }
}

// 並んだままの修正の依頼を、取り下げるか。先頭か CI が動いたか、待っても始まらない理由ができたとき。
function isStaleFix(deps: Deps, { originRunId, headSha }: CiFix): boolean {
  const run = deps.runs.listInReview().find(({ id }) => id === originRunId);
  const pullRequest = deps.ci.seen(originRunId);
  // 確認待ちでないタスクの依頼は、タスクが動くときに取り下げられる。まだ読んでいない PR は、取り込みを待つ。
  if (run === undefined || pullRequest === undefined) return false;
  // CI を読めなかった回(`ci` がない)は、落ちたままとして扱う。
  if (
    pullRequest.headSha !== headSha ||
    pullRequest.ci === "running" ||
    (pullRequest.ci !== undefined && pullRequest.ciFailed !== true)
  ) {
    return true;
  }
  const held = holdOf(deps, { run, headSha }, pullRequest, "own_fix_queued");
  return (
    held !== null &&
    held !== "item_gone" &&
    ciRepairActor({ state: "detected", reason: held }) === "person"
  );
}

// 同じ先頭の失敗は、通った後に落ち直しても ID が同じなので、見つけた時刻も合わせる。
function memoryKeyOf({ id, detectedAt }: CiRepair): string {
  return `${id}:${detectedAt.getTime()}`;
}

// 始めない理由を書く。
// 人が動く理由は、人が動く別の理由にだけ替える。消すと、同じ失敗が、人の出番の一覧から消えて戻るため。
function hold(deps: Deps, repair: CiRepair, reason: CiRepairHold | null): void {
  const told = ciRepairActor(repair) === "person";
  if (told && ciRepairActor({ state: "detected", reason }) === "factory") {
    return;
  }
  deps.ciRepairs.hold(repair.id, reason);
}

function backsOff(deps: Deps): boolean {
  return deps.clock.now().getTime() < deps.backoff.untilMs();
}

// 回数の上限に当たったことを書く。次の回から、取り込みも見張りも、問い合わせを控える。
function backOff(deps: Deps, { repository }: PullRequestRun): Outcome {
  deps.backoff.set(deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS);
  deps.log(
    `GitHub rate limit reached while handling the CI of ${repository}; skip the reads for ${RATE_LIMIT_BACKOFF_MS / 60_000} minutes`,
  );
  return LATER;
}

// 確認待ちのタスクごとの、今の PR の、見つけたままか、流し直した失敗。初期設定のタスクの PR も含める。始めない理由を書くため。
function targetsOf(deps: Deps): readonly Target[] {
  const seen = new Set<string>();
  return deps.runs.listInReview().flatMap((run) => {
    // 新しい順に並ぶので、タスクごとに最新の実行を、今の PR を作った実行とする。
    if (seen.has(run.workItemId)) return [];
    seen.add(run.workItemId);
    const { prNumber } = run;
    const repair = deps.currentRepair(run.id);
    return prNumber !== null &&
      (repair?.state === "detected" || repair?.state === "rerun")
      ? [{ run: { ...run, prNumber }, repair }]
      : [];
  });
}

async function handleSafely(
  deps: Deps,
  target: Target,
  memory: Memory,
  signal: AbortSignal,
): Promise<void> {
  try {
    await handle(deps, target, memory, signal);
  } catch (error) {
    deps.logError("Failed to look into a failed CI", error);
  }
}

async function handle(
  deps: Deps,
  target: Target,
  memory: Memory,
  signal: AbortSignal,
): Promise<void> {
  const { run, repair } = target;
  const key = memoryKeyOf(repair);
  // サーバーを起こした後に、まだ読んでいない PR と、先頭が替わった PR は、取り込みを待つ。
  const pullRequest = deps.ci.seen(run.id);
  if (pullRequest === undefined || pullRequest.headSha !== repair.headSha) {
    return;
  }
  if (repair.state === "rerun") {
    await followRerun(deps, target, pullRequest, memory);
    return;
  }
  const held = holdOf(deps, { run, headSha: repair.headSha }, pullRequest);
  if (held !== null) {
    memory.unreadSince.delete(key);
    // 待つ間に CI が流し直されうるので、覚えた原因も使わない。
    memory.verdicts.delete(key);
    if (held !== "item_gone") hold(deps, repair, held);
    return;
  }
  const known = memory.verdicts.get(key);
  if (known !== undefined) {
    await settle(deps, target, known, memory);
    return;
  }
  const unavailable = await agentUnavailable(deps);
  hold(deps, repair, unavailable?.reason ?? null);
  if (unavailable !== undefined) {
    memory.unreadSince.delete(key);
    return;
  }

  const outcome = await diagnose(deps, target, signal);
  if (outcome.kind !== "retry") memory.unreadSince.delete(key);
  switch (outcome.kind) {
    case "later":
      return;
    case "hold":
      hold(deps, repair, outcome.reason);
      return;
    case "retry":
      readAgainOr(deps, repair, memory, () => {
        giveUp(deps, repair, UNREADABLE);
      });
      return;
    case "verdict":
      memory.verdicts.set(key, outcome);
      await settle(deps, target, outcome, memory);
  }
}

// GitHub か複製を読めなかった回の後始末。読めない回が長く続いたら、人に渡す(`onTimeout`)。
function readAgainOr(
  deps: Deps,
  repair: CiRepair,
  { unreadSince }: Memory,
  onTimeout: () => void,
): void {
  const key = memoryKeyOf(repair);
  const now = deps.clock.now().getTime();
  const since = unreadSince.get(key) ?? now;
  unreadSince.set(key, since);
  if (now - since < CI_MATERIALS_RETRY_MS) return;
  // 人が流し直して、また落ちた失敗は、同じ鍵で戻る。前の時間を引き継がない。
  unreadSince.delete(key);
  onTimeout();
}

// 流し直した失敗の、結果を確かめる。
// 動いている間と、通ったときは、取り込みに任せて、GitHub に問い合わせない。
async function followRerun(
  deps: Deps,
  { run, repair }: Target,
  pullRequest: SeenPullRequest,
  memory: Memory,
): Promise<void> {
  const { rerun } = repair;
  if (rerun === null || deps.workItems.findById(run.workItemId) === undefined) {
    return;
  }
  const key = memoryKeyOf(repair);
  if (pullRequest.ci === "running" || pullRequest.ciFailed !== true) {
    memory.unreadSince.delete(key);
    return;
  }
  const read = await readSettledChecks(deps, run, repair);
  if (read.kind === "retry") {
    readAgainOr(deps, repair, memory, () => {
      giveUpRerun(deps, repair, "rerun_missing");
    });
    return;
  }
  memory.unreadSince.delete(key);
  if (read.kind !== "checks") return;
  const result = judgeCiRerun(rerun, read.checks, deps.clock.now().getTime());
  if (result === "missing") giveUpRerun(deps, repair, "rerun_missing");
  // 分け直しは、次の回に、始めてよいかを確かめてから行う。
  if (result === "failed_again") deps.ciRepairs.reopenRerun(repair.id);
}

// 始めない理由。始めてよければ null。タスクが削除されていれば `item_gone`。
// 確かめに使う記録を読めなければ、始めない。
function holdOf(
  deps: Deps,
  { run, headSha }: { readonly run: InReviewRun; readonly headSha: string },
  pullRequest: SeenPullRequest,
  // 並んでいる依頼が、この失敗を直すためのものなら、並んでいることを理由にしない。
  queue: "any" | "own_fix_queued" = "any",
): CiRepairHold | "item_gone" | null {
  try {
    const item = deps.workItems.findById(run.workItemId);
    if (item === undefined) return "item_gone";
    const { autoRun, ciFixLimit } = deps.settings.get();
    return judgeCiRepair({
      kind: run.workItemKind,
      autoRun,
      defaultBranch: run.defaultBranch,
      baseRefName: pullRequest.baseRefName,
      headSha,
      pushedSha: deps.runs.lastPushedSha(run.id),
      approved: pullRequest.approved,
      autoMerge: pullRequest.autoMerge,
      commentIntake: commentIntakeOf(deps, run.workItemId, run.id, null),
      review: deps.reviewHold(item, run, headSha),
      ciFixes: ciFixStreak(
        deps.changeRequests.listMarksByPullRequest(run.workItemId, run.id),
      ),
      ciFixLimit,
      queued:
        queue === "any" &&
        deps.changeRequests.findQueued(run.workItemId) !== undefined,
      conflicting: deps.conflicts.has(run.id),
      conflictNeedsPerson: deps.conflictNeedsPerson(run.workItemId, run.id),
      // 枠は、原因を分けるのに使わない。自動進行の切れは、`autoRun` が言う。
      factoryHolds: deps
        .factoryStops(false)
        .flatMap((stop) =>
          stop === "busy" || stop === "auto_run_off" ? [] : [stop],
        ),
    });
  } catch (error) {
    deps.logError("Failed to read the records of a failed CI", error);
    return "state_unreadable";
  }
}

// 先頭のコミットの、動き終わったチェックを読む。先頭が替わったか、PR が終わったか、CI が動いていれば `later`。
async function readSettledChecks(
  deps: Deps,
  run: PullRequestRun,
  repair: CiRepair,
): Promise<Outcome | { readonly kind: "checks"; readonly checks: HeadChecks }> {
  const read = await deps.ciJobs.readHeadChecks(run.repository, run.prNumber);
  if (!read.ok) {
    return read.failure === "gh_rate_limited" ? backOff(deps, run) : RETRY;
  }
  const checks = read.value;
  if (checks === null) return RETRY;
  // 先頭が替わったか、チェックが動き直していれば、取り込みが結果を書くのを待つ。
  if (
    checks.state !== "open" ||
    checks.headSha !== repair.headSha ||
    ciProgress(checks) === "running"
  ) {
    return LATER;
  }
  return { kind: "checks", checks };
}

// 失敗したチェックとログを読み、原因を分ける。
async function diagnose(
  deps: Deps,
  { run, repair }: Target,
  signal: AbortSignal,
): Promise<Outcome> {
  const read = await readSettledChecks(deps, run, repair);
  if (read.kind !== "checks") return read;
  const { checks } = read;
  const logs = await readLogs(deps, run, reviewCiOf(checks, repair.headSha));
  if (logs === undefined) {
    // 件数の上限で読まなかった分に失敗があるときは、読めないものとする。なければ、流し直して通ったので、取り込みに任せる。
    return checks.omitted > 0 ? { kind: "verdict", ...UNREADABLE } : LATER;
  }
  if (logs === "rate_limited") return backOff(deps, run);
  if (logs === "failed") return RETRY;
  const outcome = await divide(deps, run, repair, logs, signal);
  return outcome.kind === "verdict" && outcome.cause === "unrelated"
    ? { kind: "verdict", ...unrelatedVerdict(repair, checks) }
    : outcome;
}

// PR に関わらない失敗を、流し直すか、人に渡すか。
function unrelatedVerdict(
  { rerun }: CiRepair,
  { checks }: HeadChecks,
): Verdict {
  const cause = "unrelated";
  // もう頼んだ先頭が、また落ちた(一度通った後も含む)。2回目は頼まない。頼みが始まっていなければ、流し直したとは言わず、その理由を残す。
  if (rerun !== null) return { cause, reason: rerun.problem ?? "rerun_failed" };
  const targets = ciRerunTargets(checks);
  return targets === undefined
    ? { cause, reason: "rerun_unavailable" }
    : { cause, rerun: targets };
}

// 失敗したジョブのログを読む。通信などの失敗は、ログがないことと分け、`failed` にする。次の回に読み直すため。失敗したチェックがなければ、何も読まず、undefined を返す。
async function readLogs(
  deps: Deps,
  run: PullRequestRun,
  ci: ReturnType<typeof reviewCiOf>,
): Promise<readonly FailedCheckLog[] | "rate_limited" | "failed" | undefined> {
  const failures: string[] = [];
  const read = await collectFailedJobLogs(
    {
      readJobLog: async (repository, jobId) => {
        const answer = await deps.jobLogs.readJobLog(repository, jobId);
        if (!answer.ok) failures.push(answer.failure);
        return answer;
      },
    },
    run.repository,
    ci,
  );
  if (failures.includes("gh_rate_limited")) return "rate_limited";
  if (failures.length > 0) return "failed";
  return "logs" in read ? read.logs : undefined;
}

// ログのあるジョブの原因を、決まりとエージェントで分け、1つにまとめる。
async function divide(
  deps: Deps,
  run: PullRequestRun,
  repair: CiRepair,
  logs: readonly FailedCheckLog[],
  signal: AbortSignal,
): Promise<Outcome> {
  const read = logs.flatMap((log) => (log.kind === "read" ? [log] : []));
  if (read.length === 0) return { kind: "verdict", ...UNREADABLE };
  const materials = await readMaterials(deps, run, repair.headSha);
  if (materials === undefined) return RETRY;
  const asked = read.filter((log) => !isFetchFailureOnly(log));
  let answers: readonly CiDiagnosisAnswer[] | undefined = [];
  if (asked.length > 0) {
    const judged = await ask(deps, { ...materials, logs: asked }, signal);
    if (judged.kind !== "answers") return judged;
    ({ answers } = judged);
  }
  const unread = read.length < logs.length;
  const cause = combinedCause(
    [
      ...(unread ? (["undecided"] as const) : []),
      ...(asked.length < read.length ? (["unrelated"] as const) : []),
      ...asked.map((_log, index) => answeredCause(answers ?? [], index + 1)),
    ],
    materials.basePaths.length > 0,
  );
  if (cause === "pull_request" || cause === "base_combination") {
    return { kind: "verdict", cause, fix: true };
  }
  // 流し直すジョブは、呼ぶ側が決める(`unrelatedVerdict`)。
  if (cause === "unrelated") {
    return { kind: "verdict", cause, reason: "rerun_unavailable" };
  }
  if (answers === undefined) {
    return { kind: "verdict", cause, reason: "diagnosis_failed" };
  }
  return {
    kind: "verdict",
    cause,
    reason: unread ? "materials_unreadable" : "cause_undecided",
  };
}

// PR の差分と、取り込み先で変わったパスを、複製から読む。読めなければ undefined。
function readMaterials(
  deps: Deps,
  { repository }: PullRequestRun,
  headSha: string,
): Promise<Omit<CiDiagnosisSubject, "logs"> | undefined> {
  return deps.gitTurn(async () => {
    try {
      const synced = await deps.git.sync(repository);
      if (!synced.ok) return undefined;
      const base = await deps.git.mergeBase(repository, synced.sha, headSha);
      if (base === undefined) return undefined;
      const pathsOf = async (to: string) =>
        (await deps.git.treeDiff(repository, base, to)).map(({ path }) => path);
      return {
        changedPaths: await pathsOf(headSha),
        diff: await deps.git.textDiff(repository, base, headSha),
        basePaths: base === synced.sha ? [] : await pathsOf(synced.sha),
      };
    } catch (error) {
      deps.logError("Failed to read the changes of a failed CI", error);
      return undefined;
    }
  });
}

// エージェントに、ジョブごとの原因を1回だけ答えさせる。答えを使えなければ、`answers` は undefined。
async function ask(
  deps: Deps,
  subject: CiDiagnosisSubject,
  signal: AbortSignal,
): Promise<
  | Outcome
  | {
      readonly kind: "answers";
      readonly answers: readonly CiDiagnosisAnswer[] | undefined;
    }
> {
  const startedAt = deps.clock.now().getTime();
  const { result, trace } = await judgeWithoutTools(
    deps,
    {
      label: LABEL,
      // モデルと effort は、登録の前の確かめと同じ設定で選ぶ。判断を足したが、設定は足さない。
      purpose: "readiness",
      prompt: () => ciDiagnosisPrompt(subject, () => deps.ids.generate()),
      format: deps.format,
      limits: CI_DIAGNOSIS_LIMITS,
    },
    signal,
  );
  deps.log(diagnosis(LABEL, trace, deps.clock.now().getTime() - startedAt));
  if (result.kind === "judged") {
    return { kind: "answers", answers: result.answer };
  }
  if (result.kind === "timed_out" || result.kind === "failed") {
    return signal.aborted ? LATER : { kind: "answers", answers: undefined };
  }
  return { kind: "hold", reason: result.kind };
}

// PR と記録を読み直し、失敗が今のものなら、原因を書くか、流し直すか、修正の依頼を並べる。判断の間に、人が push したり、流し直したりするため。
// PR か先頭か CI を読めなければ、覚えた原因を残し、次の回に読み直す。読めれば、書いても書かなくても、覚えた原因を捨てる。
// 必須のステータスが報告されないままの PR は、CI の進み具合が `none` のままなので、動いていないことだけを確かめる。
async function settle(
  deps: Deps,
  target: Target,
  verdict: Verdict,
  memory: Memory,
): Promise<void> {
  const { run, repair } = target;
  const { states, rateLimited } = await deps.pullRequests.states(
    run.repository,
    [run.prNumber],
  );
  if (rateLimited) backOff(deps, run);
  const status = states.get(run.prNumber);
  if (
    status === undefined ||
    (status.state === "open" &&
      (status.headSha === null || status.ci === undefined))
  ) {
    return;
  }
  memory.verdicts.delete(memoryKeyOf(repair));
  if (!stillFails(status, repair)) return;
  if (
    "rerun" in verdict &&
    !(await confirmJobs(deps, target, verdict, memory))
  ) {
    return;
  }
  const held = holdOf(deps, { run, headSha: repair.headSha }, status);
  if (held !== null) {
    if (held !== "item_gone") hold(deps, repair, held);
  } else if ("rerun" in verdict) {
    await rerunJobs(deps, target, verdict);
  } else if ("fix" in verdict) {
    queueFix(deps, target, verdict);
  } else {
    giveUp(deps, repair, verdict);
  }
}

// 失敗が、今の PR のものか。閉じた PR、別の先頭、動いている CI、通った CI は、当てはまらない。
function stillFails(
  status: PullRequestStatus,
  { headSha }: CiRepair,
): status is Extract<PullRequestStatus, { state: "open" }> {
  return (
    status.state === "open" &&
    status.headSha === headSha &&
    status.ci !== "running" &&
    status.ciFailed === true
  );
}

// 流し直す直前に、失敗しているジョブが、原因を分けたジョブのままかを読み直す。
// 人が流し直して、また落ちていれば、前のジョブの ID では、新しい試行を見分けられない。次の回に、原因から分け直す。
// 読めなければ、覚えた原因を戻し、次の回に読み直す。
async function confirmJobs(
  deps: Deps,
  { run, repair }: Target,
  verdict: RerunVerdict,
  memory: Memory,
): Promise<boolean> {
  const key = memoryKeyOf(repair);
  // PR の読み直しで回数の上限に当たっていれば、続けて問い合わせない。
  const read = backsOff(deps)
    ? LATER
    : await readSettledChecks(deps, run, repair);
  if (read.kind === "retry" || backsOff(deps)) {
    memory.verdicts.set(key, verdict);
  }
  if (read.kind === "retry") {
    readAgainOr(deps, repair, memory, () => {
      giveUp(deps, repair, {
        cause: verdict.cause,
        reason: "rerun_unavailable",
      });
    });
    return false;
  }
  memory.unreadSince.delete(key);
  if (read.kind !== "checks") return false;
  const jobIds = new Set(ciRerunTargets(read.checks.checks)?.jobIds);
  return (
    jobIds.size === verdict.rerun.jobIds.length &&
    verdict.rerun.jobIds.every((id) => jobIds.has(id))
  );
}

// 失敗したジョブを流し直す。頼みは、ワークフローの実行ごとに1回だけで、断られても、時間切れでも、頼み直さない。
async function rerunJobs(
  deps: Deps,
  { run, repair }: Target,
  { cause, rerun: { jobIds, runIds } }: RerunVerdict,
): Promise<void> {
  const at = deps.clock.now();
  if (!deps.ciRepairs.startRerun(repair.id, { cause, jobIds, at })) return;
  deps.log(
    `Rerunning the failed CI jobs of ${run.repository}#${run.prNumber} once`,
  );
  for (const runId of runIds) {
    const answer = await deps.ciJobs.rerunFailedJobs(run.repository, runId);
    const sent = answer.ok ? answer.value : MAYBE_SENT.includes(answer.failure);
    if (sent) continue;
    if (!answer.ok && answer.failure === "gh_rate_limited") backOff(deps, run);
    // 1つでも断られれば、残りを流し直しても、CI は通らない。
    giveUpRerun(deps, repair, "rerun_refused");
    return;
  }
}

// 修正の依頼を並べる。中身は決まった文だけで、CI のログの文もエージェントの文も入れない。
function queueFix(
  deps: Deps,
  { run, repair }: Target,
  { cause }: FixVerdict,
): void {
  const at = deps.clock.now();
  const queued = deps.ciRepairs.startFix(repair.id, {
    cause,
    at,
    request: {
      id: deps.ids.generate(),
      workItemId: run.workItemId,
      originRunId: run.id,
      requestedAt: at,
      entries: [
        {
          id: deps.ids.generate(),
          kind: "auto_ci",
          github: null,
          body: AUTO_CI_ENTRY_BODY,
        },
      ],
    },
  });
  if (!queued) return;
  deps.log(
    `Queued a fix for the failed CI of ${run.repository}#${run.prNumber}`,
  );
  deps.onMayStart();
}

function giveUp(deps: Deps, { id }: CiRepair, verdict: GiveUpVerdict): void {
  deps.ciRepairs.giveUp(id, { ...verdict, at: deps.clock.now() });
}

function giveUpRerun(
  deps: Deps,
  { id }: CiRepair,
  reason: CiRepairGiveUp,
): void {
  deps.ciRepairs.giveUpRerun(id, { reason, at: deps.clock.now() });
}
