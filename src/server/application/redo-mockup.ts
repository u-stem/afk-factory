import { redoableMockupOf } from "@/server/application/mockup-redo-records";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import { readRunSettings } from "@/server/application/run-settings";
import { MS_PER_MINUTE } from "@/server/application/run-work-item-context";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { mockupSkipReason } from "@/server/domain/design-mockup";
import { validateRedoNote } from "@/server/domain/gate-document";
import {
  type MockupPlace,
  tidyMockupPlace,
} from "@/server/domain/mockup-revision";
import { workTreeOwnerId } from "@/server/domain/run";
import { stageLimitsOf } from "@/server/domain/stage-limits";
import type { FieldError } from "@/server/domain/validation";

export type RedoMockup = (
  workItemId: string,
  runId: string,
  input: {
    readonly digest: string;
    readonly note: string;
    /** 注文を送った入口。注文と一緒に残す。 */
    readonly entry: DecisionEntry;
    readonly places: readonly MockupPlace[];
  },
) => Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        "not_found" | "conflict" | "worktree_missing" | "mockup_unaffordable";
    }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
>;

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;
const WORKTREE_MISSING = { ok: false, reason: "worktree_missing" } as const;
const UNAFFORDABLE = { ok: false, reason: "mockup_unaffordable" } as const;

/**
 * 人が、設計の門で止めた実行の画面のモックアップだけを、注文を添えて直させるユースケースを作る。
 *
 * 設計のやり直し(`createRedoGateDocument`)と違い、新しい実行を足さず、止めた同じ実行を再開して直させる。設計と反証は変えない。
 * 注文の決まりは、設計のやり直しと同じである(`validateRedoNote`)。場所の形は、入口が確かめる。
 * 画面が見せた設計の指紋(`digest`)が、今の設計の指紋と違えば `conflict` にする。指紋は今の見本を含むので、直す前の見本を見ていた画面からの頼みも断る。
 * タスクが一時停止でないか、直しを頼める実行でなければ(`redoableMockupOf`)、`conflict` にする。
 * 実行の残りの金額か時間が、見本の上限と、実装を始める分に足りなければ `mockup_unaffordable` にする(`mockupSkipReason`)。流す側も、始める前に同じ関数で確かめる。
 * 作業のフォルダがなければ `worktree_missing` にする。再開しても、同じ名前の失敗になるため。
 * 作業のフォルダを確かめた後に、タスクと実行と設計を読み直してから書く。待つ間に承認、中止、ほかの直しがあれば `conflict`。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps タスク、実行、設計、直しの保存先、設定とプロダクトの上限の上書き、git の ports、実行の場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns タスクと実行の ID、見せた設計の指紋と注文と場所を受け取り、成功か理由を返す関数。
 */
export function createRedoMockup(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "redoMockup">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly mockupRevisions: Pick<MockupRevisionRepository, "listByRun">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** タスクのプロダクトの、実行の上限の上書きを読む。 */
  readonly products: Pick<ProductRepository, "findRunLimits">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): RedoMockup {
  // タスクと止めた実行と設計を読み、直しを頼めるかを決める。
  function redoable(
    workItemId: string,
    runId: string,
    digest: string,
  ):
    | {
        readonly ok: true;
        readonly run: Run;
        readonly productId: string | null;
      }
    | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    const revisions = deps.mockupRevisions.listByRun(runId);
    return item.status === "paused" &&
      redoableMockupOf(deps, run, revisions)?.digest === digest
      ? { ok: true, run, productId: item.effectiveProductId }
      : CONFLICT;
  }

  return async (workItemId, runId, input) => {
    const note = validateRedoNote(input.note);
    if (!note.ok) return { ok: false, reason: "invalid", errors: note.errors };
    const first = redoable(workItemId, runId, input.digest);
    if (!first.ok) return first;
    // 上限は、再開した実行が読む値と同じく、タスクのプロダクトの上書きを重ねる(`readRunSettings`)。
    const settings = readRunSettings(deps, first.productId);
    const left = {
      budgetUsd: settings.budgetUsd - first.run.costUsd,
      timeMs: settings.timeLimitMinutes * MS_PER_MINUTE - first.run.activeMs,
    };
    if (mockupSkipReason(left, stageLimitsOf(settings).mockup) !== undefined) {
      return UNAFFORDABLE;
    }
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return WORKTREE_MISSING;
    // 作業のフォルダを確かめて待つ間に、承認、中止、ほかの直しが入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    if (!redoable(workItemId, runId, input.digest).ok) return CONFLICT;
    const written = deps.workItems.redoMockup({
      workItemId,
      runId,
      note: note.value,
      entry: input.entry,
      places: input.places.map(tidyMockupPlace),
      change: {
        at: deps.clock.now(),
        actor: "human",
        reason: "mockup_redone",
      },
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
