import type { Clock } from "@/server/application/ports/clock";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  needsPatternJudgement,
  patternMarkAfterUpdate,
} from "@/server/domain/pattern-routing";
import { isCanceledMidRun, latestImplementationRun } from "@/server/domain/run";
import type { FieldError } from "@/server/domain/validation";
import {
  applyWorkItemChanges,
  returnsPatternToFactory,
  validateWorkItemChanges,
  type WorkItem,
} from "@/server/domain/work-item";
import { reviewPlacementErrors } from "@/server/domain/work-item-repository-choice";

type UpdateWorkItemInput = {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly productId?: string | null | undefined;
  readonly repository?: string | null | undefined;
  /** 原因のタスクの ID。null なら、結びを外す。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。null なら、種別の既定のパターンに戻す。 */
  readonly pattern?: string | null | undefined;
  /** 真なら、パターンの選びを外して、ファクトリーに選び直させる。 */
  readonly returnPatternToFactory?: boolean | undefined;
  /** 開始日時。null なら、待たない。 */
  readonly startAfter?: Date | null | undefined;
  /** 「録画を残す」の入切。 */
  readonly recording?: boolean | undefined;
};

type UpdateWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

/** 変更を求めた入口。MCP の入口だけ、入力待ちのタスクの、タイトルと説明を変えられない。パターンは、作業の依頼を任せる間だけ選べる。 */
type UpdateEntry = "human" | "mcp";

export type UpdateWorkItem = (
  id: string,
  input: UpdateWorkItemInput,
  entry?: UpdateEntry,
) => UpdateWorkItemResult;

// 変更の確かめに渡す、今のタスクと、確かめに要る事実。
function editedItemOf(
  deps: Pick<
    Parameters<typeof createUpdateWorkItem>[0],
    | "runs"
    | "inputRequests"
    | "pullRequests"
    | "workRequestsDelegated"
    | "documentApprovalDelegated"
  >,
  current: WorkItem,
  entry: UpdateEntry,
) {
  const { id } = current;
  // 実行は新しい順に並ぶので、修正の実行を除いた最初が最新である。
  const latestRun = latestImplementationRun(deps.runs.listByWorkItem(id));
  const hasOpenInputRequest = deps.inputRequests.findOpen(id) !== undefined;
  return {
    ...current,
    entry,
    patternDelegated: deps.workRequestsDelegated?.() === true,
    documentsDelegated: deps.documentApprovalDelegated?.() === true,
    hasOpenInputRequest,
    canceledMidRun: isCanceledMidRun(
      current.status,
      latestRun?.result,
      hasOpenInputRequest,
      current.status === "canceled" &&
        current.kind === "review" &&
        deps.pullRequests.pullRequestCancelReason(id) !== null,
    ),
  };
}

// ファクトリーに選び直させる変更は、判断を起こすためのものなので、効くときは、どの入口でも、人の更新として扱う。
function markEntryOf(
  input: UpdateWorkItemInput,
  entry: UpdateEntry,
  current: WorkItem,
): UpdateEntry {
  const returns = returnsPatternToFactory(input, {
    entry,
    patternChosenBy: current.patternChosenBy ?? null,
  });
  return returns ? "human" : entry;
}

// 更新の後のタスクが、パターンの判断を待つか。
function awaitsJudgement(
  current: WorkItem,
  next: NonNullable<ReturnType<typeof applyWorkItemChanges>>,
  patternJudgedAt: Date | null,
  updatedAt: Date,
): boolean {
  return needsPatternJudgement({
    source: current.source,
    splitChild: current.splitChild === true,
    kind: next.kind,
    status: current.status,
    pattern: next.pattern,
    patternChosenBy: next.patternChosenBy,
    patternJudgedAt,
    updatedAt,
  });
}

/**
 * タスクの値を変えるユースケースを作る。
 *
 * 返す関数は、値の形を呼び出し側が検査済みであるとする。送られた項目だけを変える。
 * 値が変わらないときは、書かず、更新日時も進めない。
 * 原因のタスクは、送ったときだけ変える。結べるかは、削除していない実装のタスクかで決める(`validateWorkItemChanges`)。
 * パターンも、送ったときだけ変える。選べるパターンかと、変えてよい状態か(`locksPattern`)は、`validateWorkItemChanges` が決める。
 * パターンを送ると、今と同じ値でも、選んだものを人にして書く。ファクトリーが選んだパターンは、タイトルか説明を変えると消える。決まりは `validateWorkItemChanges` と `applyWorkItemChanges` にある。
 * 選びを外してファクトリーに選び直させる変更(`returnPatternToFactory`)は、パターンと選んだものと理由と判断の印を空にする。受けるのは、ファクトリーにパターンを選ばせられるタスクで、作業を始める前のものだけである(`validateWorkItemChanges`)。
 * 開始日時は、着手待ちと保留の間だけ変えられる。今と違う値にするときだけ、過ぎていないかと、先すぎないかを確かめる(`validateWorkItemChanges`)。
 * 「録画を残す」の入切も、着手待ちと保留の間だけ変えられる。今と同じ値は、状態によらず受ける(`validateWorkItemChanges`)。
 * 選んだものと理由と判断の印が変わるだけの変更も、タスク自身の値の変更として、更新日時を進める。
 * 画面か CLI の入口の更新で、タスクが判断を待つ状態になったら、`onJudgementWaiting` を呼ぶ。
 * 判断の印は、文を変えない更新では、新しい更新日時に移す。MCP の入口の更新は、新しい判断を起こさないように印を書く(`patternMarkAfterUpdate`)。
 *
 * レビューのタスクは、行き先を、元の PR のリポジトリにだけ変えられる(`reviewPlacementErrors`)。プロダクトかリポジトリを変えるときだけ確かめる。見分けは、GitHub の ID で行う。
 * MCP の入口(`entry` が `mcp`)がパターンを選べるのは、作業の依頼を任せる間だけである(`workRequestsDelegated`)。
 * 要件と設計の承認を任せていない間(`documentApprovalDelegated`)は、MCP の入口は、人の確認を待つ門を減らせない(`locked`)。
 * MCP の入口の `returnPatternToFactory` は、手で選んだ流れを戻すときだけ効く(`returnsPatternToFactory`)。
 * MCP の入口(`entry` が `mcp`)は、入力待ちのタスクの、タイトルと説明を変えられない(`locked`)。人が止まりを読んで「続ける」を押した後に、続きの頼みが変わらないようにするため。
 * 進行中、一時停止、入力待ちから中止したタスクかは、PR を作る側の最新の実行と、開いた入力待ちの止まりから決める(`isCanceledMidRun`)。修正の実行は、中止した後の状態を決めない。
 *
 * @param deps 保存先、プロダクトの保存先、実行の保存先、入力待ちの止まりの保存先、時刻の ports。
 * @returns 変えたら成功を、決まりに合わなければ理由を、タスクがなければ `not_found` を返す関数。
 */
export function createUpdateWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  /** レビューのタスクの、元の PR のリポジトリを読む。 */
  readonly pullRequests: Pick<
    PullRequestIntakeStore,
    "findByWorkItem" | "pullRequestCancelReason"
  >;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  /** 入力待ちから中止したタスクを、開いた止まりで見分ける。 */
  readonly inputRequests: Pick<InputRequestRepository, "findOpen">;
  readonly clock: Clock;
  /** 作業の依頼を、MCP の入口に任せているか。任せる間だけ、MCP の入口がパターンを選べる。省くと、任せない。 */
  readonly workRequestsDelegated?: () => boolean;
  /** 要件と設計の承認を、MCP の入口に任せているか。任せない間は、MCP の入口が門を減らせない。省くと、任せない。 */
  readonly documentApprovalDelegated?: () => boolean;
  /** 画面か CLI の入口の更新で、タスクが判断を待つ状態になったときに呼ぶ。パターンの判断を急がせる。省くと、呼ばない。 */
  readonly onJudgementWaiting?: () => void;
}): UpdateWorkItem {
  return (id, input, entry = "human") => {
    // リポジトリは今のプロダクトに照らして確かめるので、確かめる前に今のタスクを読む。
    const current = deps.repository.findById(id);
    if (current === undefined) return { ok: false, reason: "not_found" };
    const item = editedItemOf(deps, current, entry);
    const changes = validateWorkItemChanges(
      input,
      item,
      (productId) =>
        deps.products
          .findById(productId)
          ?.repositories.map((repository) => repository.fullName),
      (causeId) => deps.repository.findById(causeId),
      () => deps.clock.now(),
    );
    if (!changes.ok) {
      return { ok: false, reason: "invalid", errors: changes.errors };
    }
    const next = applyWorkItemChanges(current, changes.value);
    if (next === undefined) return { ok: true };
    // レビューのタスクは、行き先を変えるときだけ、元の PR のリポジトリかを確かめる。
    const origin =
      current.kind === "review" &&
      (input.productId !== undefined || input.repository !== undefined)
        ? deps.pullRequests.findByWorkItem(id)
        : undefined;
    if (origin !== undefined) {
      const errors = reviewPlacementErrors(
        {
          productId: next.productId,
          repository: next.repository,
          repositories:
            next.productId === null
              ? undefined
              : deps.products.findById(next.productId)?.repositories,
        },
        { fullName: origin.repository, githubId: origin.repositoryId },
      );
      if (errors.length > 0) return { ok: false, reason: "invalid", errors };
    }
    // bun:sqlite は同期で、このユースケースも同期で走る。読んでから書くまでに、他の書き込みは入らない。
    const updatedAt = deps.clock.now();
    const markEntry = markEntryOf(input, entry, current);
    // 文を変えない更新は、判断の印を新しい更新日時に移す。MCP の入口の更新は、判断を起こさないよう、印を書く。
    const patternJudgedAt = patternMarkAfterUpdate({
      current,
      next: {
        ...next,
        source: current.source,
        splitChild: current.splitChild === true,
        status: current.status,
      },
      entry: markEntry,
      updatedAt,
    });
    // タイトルか説明を変えたときだけ、文を変えた時刻を進める。種別などだけの更新では、省いて、今の値を残す。
    const textChanged =
      next.title !== current.title || next.description !== current.description;
    deps.repository.update(id, {
      ...next,
      patternJudgedAt,
      updatedAt,
      ...(textChanged ? { textUpdatedAt: updatedAt } : {}),
    });
    // 人が文を直して、判断を待つ状態になったら、次の間隔を待たずに判断させる。MCP の入口の更新は、ファクトリーに選び直させる変更のほかは、判断を起こさない。
    if (
      markEntry !== "mcp" &&
      awaitsJudgement(current, next, patternJudgedAt, updatedAt)
    ) {
      deps.onJudgementWaiting?.();
    }
    return { ok: true };
  };
}
