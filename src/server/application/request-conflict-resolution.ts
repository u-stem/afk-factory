import { carriedEntries } from "@/server/application/carried-entries";
import {
  type AutomatedLimitReached,
  automatedLimitRefusalOf,
} from "@/server/application/comment-intake-state";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { queueEntry } from "@/server/application/queue-change-request";
import {
  asksToResolveConflict,
  type ChangeRequest,
  type ChangeRequestRefusal,
  CONFLICT_ENTRY_BODY,
  conflictKindsReplacedBy,
  isAutoCiOnly,
  isSeenByAsker,
  judgeChangeRequest,
  someEntryAnswers,
} from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

type RequestConflictResolutionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: ChangeRequestRefusal | "not_conflicting";
    };

export type RequestConflictResolution = (
  workItemId: string,
  entry: DecisionEntry,
) => RequestConflictResolutionResult;

/** MCP の入口が呼ぶ衝突の解消の依頼。画面と CLI の断りに、回数の上限の断りが加わる。 */
export type RequestMcpConflictResolution = (
  workItemId: string,
  entry: DecisionEntry,
) => RequestConflictResolutionResult | AutomatedLimitReached;

type RequestConflictResolutionDeps = {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "lastPushedSha"
  >;
  readonly conflicts: Pick<PullRequestConflicts, "has">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    | "add"
    | "appendToQueued"
    | "findQueued"
    | "convertQueuedAutoEntries"
    | "listMarksByPullRequest"
    | "findByRunId"
  >;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 新しい依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
};

/**
 * 確認待ちのタスクの PR の、既定のブランチとの衝突を、ファクトリーに解消してもらう依頼を出すユースケースを作る。
 *
 * 依頼の中身は、衝突の解消の依頼の1件(画面と端末は `conflict`、MCP の入口は `delegated_conflict`)で、文は決まっている(`CONFLICT_ENTRY_BODY`)。
 * 修正依頼を出す操作(`createRequestChanges`)と同じに、並んでいる依頼があれば末尾に足し、なければ新しい依頼を作って、着手の確かめを促す。
 * 実行の準備が、既定のブランチを取り込み、衝突を解消させる(`docs/factory/pipeline.md` の「衝突の解消の準備」)。
 * 並べられるのは、PR を作った実行に、衝突の印が付いているときだけである。印は、PR の取り込みが GitHub を読んで付ける。
 * 並んでいる依頼が、人が今頼んだ中身を持ち、衝突の解消を含むときは、足さずに成功にする。文が決まっていて、2回頼む意味がないため。
 * MCP の入口からは、MCP の中身を持つ依頼が衝突の解消を含むときも、同じに成功にする。
 * ファクトリーが並べた衝突の解消の依頼(`auto_conflict`)があるときは、その中身を、頼んだ中身に替える。2件目は足さない。頼んだ依頼になり、自動進行が切れていても始まる。
 * 人が頼むときは、MCP から頼んだ衝突の解消(`delegated_conflict`)も、人の中身(`conflict`)に替える(`conflictKindsReplacedBy`)。
 * ただし、後ろに MCP からの中身が並んでいる依頼には、人の中身を末尾に足す。人の中身が前にあるだけでは、承認と自動マージの確かめが外れないためである(`isSeenByAsker`)。人がもう頼んでいたときも、同じである。
 * ファクトリーが並べた依頼を替えるときは、新しく並べる依頼と同じ中身を持ち越して、その依頼の先頭に足す(`carriedEntries`)。ファクトリーが並べた依頼は何も持ち越さないので、そのまま頼んだ依頼になると、前に失敗したコメントの依頼のコメントが、失われるため。
 * 実行を始めた依頼は、並んでいる依頼ではない。失敗して確認待ちに戻り、まだ衝突していれば、もう一度頼める。
 * 実行が動いている間は、タスクが確認待ちでないので、断る。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps タスク、実行、修正依頼の保存先と、衝突の印の置き場と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * @returns タスクがないか消してあれば `not_found` を、受けられなければ `ChangeRequestRefusal` の理由を、衝突していなければ `not_conflicting` を、並べたか、もう並んでいれば成功を返す関数。
 */
export function createRequestConflictResolution(
  deps: RequestConflictResolutionDeps,
): RequestConflictResolution {
  return createResolution<never>(deps, () => undefined);
}

/**
 * MCP の入口の、衝突の解消を依頼するユースケースを作る。
 *
 * 画面と CLI の操作(`createRequestConflictResolution`)と違い、人の依頼を挟まない修正の回数の上限に従う(`automatedLimitRefusalOf`)。
 * もう頼んである解消は、上限に達していても成功にする。
 *
 * @param deps 画面の操作と同じものと、上限を読む設定。
 * @returns 画面の操作の結果に、`automated_revision_limit` と上限の断りを加えて返す関数。
 */
export function createRequestMcpConflictResolution(
  deps: RequestConflictResolutionDeps & {
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
): RequestMcpConflictResolution {
  return createResolution(deps, (workItemId, originRunId) =>
    automatedLimitRefusalOf(deps, workItemId, originRunId),
  );
}

// `refusalOf` は、ほかの決まりを通った依頼を、並べる前に断る。
function createResolution<Refusal>(
  deps: RequestConflictResolutionDeps,
  refusalOf: (workItemId: string, originRunId: string) => Refusal | undefined,
): (
  workItemId: string,
  entry: DecisionEntry,
) => RequestConflictResolutionResult | Refusal {
  // 並んでいる依頼の今の中身の分を空けて、上限を超えないように、持ち越す中身を読む。
  function carriedInto(
    workItemId: string,
    originRunId: string,
    queued: Pick<ChangeRequest, "entries">,
  ) {
    return carriedEntries(deps, workItemId, originRunId).slice(
      0,
      Math.max(0, REQUEST_ENTRIES_MAX - queued.entries.length),
    );
  }

  // 替える中身があれば、同じ文の中身をもう1件足さず、その中身を、頼んだ中身に替える。替えたら true。
  // ファクトリーが並べた依頼だけのときは、新しく並べる依頼と同じに、前に失敗したコメントの依頼のコメントを、先頭に持ち越す。探すときは、ファクトリーが並べた依頼を飛ばす。
  // 人が頼むときに、替えても、後ろに MCP の中身が残る依頼は、替えない。末尾に足して、人が見た依頼にするため(`isSeenByAsker`)。
  // 足しただけでは促されないので、ここで促す。
  function takeOver(
    workItemId: string,
    originRunId: string,
    queued: Pick<ChangeRequest, "entries">,
    kind: "conflict" | "delegated_conflict",
  ): boolean {
    const replaced = conflictKindsReplacedBy(kind);
    if (!queued.entries.some((one) => replaced.includes(one.kind))) {
      return false;
    }
    const after = queued.entries.map((one) => ({
      kind: replaced.includes(one.kind) ? kind : one.kind,
    }));
    if (kind === "conflict" && !isSeenByAsker(after)) return false;
    const converted = deps.changeRequests.convertQueuedAutoEntries(
      workItemId,
      { kind, body: CONFLICT_ENTRY_BODY },
      // 自動進行によらず始まる依頼は、並べたときに持ち越し済みである。
      someEntryAnswers("startsWithoutAutoRun", queued.entries)
        ? []
        : carriedInto(workItemId, originRunId, queued),
    );
    if (converted) deps.onMayStart();
    return converted;
  }

  return (workItemId, entry) => {
    const kind = entry === "mcp" ? "delegated_conflict" : "conflict";
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const refusal = judgeChangeRequest(item);
    if (!refusal.ok) return refusal;
    // 新しい順に並ぶので、タスクごとに最初の実行が、PR を作った実行である。
    const origin = deps.runs
      .listInReview()
      .find((run) => run.workItemId === workItemId);
    // 確認待ちなのに PR を作った実行がない行は、依頼の結び先がない。確認待ちでないものとして断る。
    if (origin === undefined) {
      return { ok: false, reason: "not_change_requestable" };
    }
    if (!deps.conflicts.has(origin.id)) {
      return { ok: false, reason: "not_conflicting" };
    }
    const queued = deps.changeRequests.findQueued(workItemId);
    if (queued !== undefined && isAskedAlready(queued, entry)) {
      return { ok: true };
    }
    const limited = refusalOf(workItemId, origin.id);
    if (limited !== undefined) return limited;
    if (queued !== undefined && takeOver(workItemId, origin.id, queued, kind)) {
      return { ok: true };
    }
    // 決まりに合うと分かってから、ID を使う。
    const queuedNow = queueEntry(
      deps,
      workItemId,
      origin.id,
      {
        id: deps.idGenerator.generate(),
        kind,
        github: null,
        body: CONFLICT_ENTRY_BODY,
      },
      { carryOver: true },
    );
    // 自動進行を待っていた依頼(GitHub のコメントだけの依頼)は、足した今から、自動進行によらず始まる。足しただけでは促されないので、ここで促す。
    if (queuedNow.ok && waitedForPerson(queued)) {
      deps.onMayStart();
    }
    return queuedNow;
  };
}

// 頼んだ側の中身を持ち、衝突の解消を含む依頼は、もう頼んである。人にとっては、MCP からの中身だけの依頼と、人の中身より後に MCP の中身が足された依頼は、当たらない。
function isAskedAlready(
  { entries }: Pick<ChangeRequest, "entries">,
  entry: DecisionEntry,
): boolean {
  const asked =
    entry === "mcp"
      ? someEntryAnswers("startsWithoutAutoRun", entries)
      : isSeenByAsker(entries);
  return asked && asksToResolveConflict(entries);
}

// 人の中身を足すと、始まるようになる依頼か。自動進行によらず始まる中身を、まだ持たない依頼である。
// 落ちた CI の修正だけの依頼に足したときは、`queueEntry` が促しているので、当てはまらない。
function waitedForPerson(
  queued: Pick<ChangeRequest, "entries"> | undefined,
): boolean {
  return (
    queued !== undefined &&
    !someEntryAnswers("startsWithoutAutoRun", queued.entries) &&
    !isAutoCiOnly(queued.entries)
  );
}
