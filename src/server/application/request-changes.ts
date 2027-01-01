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
import { queueEntry } from "@/server/application/queue-change-request";
import {
  type ChangeRequestRefusal,
  judgeChangeRequest,
  validateChangeRequestContent,
} from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { FieldError } from "@/server/domain/validation";

type RequestChangesResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: ChangeRequestRefusal };

export type RequestChanges = (
  workItemId: string,
  input: { readonly content: string; readonly entry: DecisionEntry },
) => RequestChangesResult;

/** MCP の入口が呼ぶ修正依頼。画面と CLI の断りに、回数の上限の断りが加わる。 */
export type RequestMcpChanges = (
  workItemId: string,
  input: { readonly content: string; readonly entry: DecisionEntry },
) => RequestChangesResult | AutomatedLimitReached;

type RequestChangesDeps = {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "lastPushedSha"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    | "add"
    | "appendToQueued"
    | "findQueued"
    | "listMarksByPullRequest"
    | "findByRunId"
  >;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 新しい依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
};

/**
 * 確認待ちのタスクに、人の修正依頼を出すユースケースを作る。MCP の入口は、回数の上限を足した `createRequestMcpChanges` を使う。
 *
 * 並んでいる依頼があれば、その末尾に、打った文の中身(画面と端末は `screen`、MCP の入口は `delegated`)を足す。実行を始めた依頼には、足さない。
 * 並んでいる依頼がなければ、新しい依頼を作る。前の修正の実行が、失敗したか中止されていれば、
 * その依頼の GitHub のコメントのすべてを、新しい依頼の先頭に持ち越す(`carriedEntries`)。
 * ファクトリーが並べた、落ちた CI の修正だけの依頼に足すときも、同じに持ち越す(`queueEntry`)。
 * 新しい依頼を並べた後に、着手の確かめを促す。実行を始めるのは、着手の確かめである(`start-next-work-item.ts`)。
 * 枠が空いていれば、次の間隔を待たずに始める。
 * 依頼の中身は、打った文の1件にする。種別は、入口の本文からは受け取らず、呼んだ入口(`entry`)で決める。
 * MCP の入口の呼び直しで、依頼が増えないように、並んでいる依頼に、MCP からの同じ文(前後の空白を除いた形)があれば、足さずに成功にする。
 * 依頼は、PR を作った実行に結ぶ。同期の取り込み(`createSyncPullRequests`)と同じく、`listInReview` が返す、タスクの最新の実行を使う。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps タスク、実行、修正依頼の保存先と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * 並んでいる依頼の中身が、上限(`REQUEST_ENTRIES_MAX`)に達しているときは、足さずに `change_request_full` で断る。
 * 新しい依頼の中身は、持ち越した中身と打った中身を合わせて、上限を超えない。持ち越しは、打った中身の分を空けて切る。
 *
 * @returns タスクがないか消してあれば `not_found` を、内容が決まりに合わなければ `invalid` を、受けられなければ `ChangeRequestRefusal` の理由を、並べたら成功を返す関数。
 */
export function createRequestChanges(deps: RequestChangesDeps): RequestChanges {
  return createChanges<never>(deps, () => undefined);
}

/**
 * MCP の入口の、修正依頼を出すユースケースを作る。
 *
 * 画面と CLI の操作(`createRequestChanges`)と違い、人の依頼を挟まない修正の回数の上限に従う(`automatedLimitRefusalOf`)。
 * 同じ文の呼び直しは、上限に達していても成功にする。
 *
 * @param deps 画面の操作と同じものと、上限を読む設定。
 * @returns 画面の操作の結果に、`automated_revision_limit` と上限の断りを加えて返す関数。
 */
export function createRequestMcpChanges(
  deps: RequestChangesDeps & {
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
): RequestMcpChanges {
  return createChanges(deps, (workItemId, originRunId) =>
    automatedLimitRefusalOf(deps, workItemId, originRunId),
  );
}

// `refusalOf` は、ほかの決まりを通った依頼を、並べる前に断る。
function createChanges<Refusal>(
  deps: RequestChangesDeps,
  refusalOf: (workItemId: string, originRunId: string) => Refusal | undefined,
): (
  workItemId: string,
  input: { readonly content: string; readonly entry: DecisionEntry },
) => RequestChangesResult | Refusal {
  // 並んでいる依頼に、MCP からの同じ文があるか。
  function isQueuedAlready(workItemId: string, body: string): boolean {
    return (
      deps.changeRequests
        .findQueued(workItemId)
        ?.entries.some(
          (entry) => entry.kind === "delegated" && entry.body === body,
        ) === true
    );
  }

  return (workItemId, input) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const content = validateChangeRequestContent(input.content);
    if (!content.ok) {
      return { ok: false, reason: "invalid", errors: content.errors };
    }
    const refusal = judgeChangeRequest(item);
    if (!refusal.ok) return refusal;
    const delegated = input.entry === "mcp";
    if (delegated && isQueuedAlready(workItemId, content.value)) {
      return { ok: true };
    }
    // 新しい順に並ぶので、タスクごとに最初の実行が、PR を作った実行である。
    const origin = deps.runs
      .listInReview()
      .find((run) => run.workItemId === workItemId);
    // 確認待ちなのに PR を作った実行がない行は、依頼の結び先がない。確認待ちでないものとして断る。
    if (origin === undefined) {
      return { ok: false, reason: "not_change_requestable" };
    }
    const limited = refusalOf(workItemId, origin.id);
    if (limited !== undefined) return limited;
    // 決まりに合うと分かってから、ID と時刻を使う。
    const typed = {
      id: deps.idGenerator.generate(),
      kind: delegated ? "delegated" : "screen",
      github: null,
      body: content.value,
    } as const;
    return queueEntry(deps, workItemId, origin.id, typed, { carryOver: true });
  };
}
