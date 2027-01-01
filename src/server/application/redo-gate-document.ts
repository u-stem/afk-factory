import { redoableGateOf } from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import { readRunSettings } from "@/server/application/run-settings";
import { MS_PER_MINUTE } from "@/server/application/run-work-item-context";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import {
  combinesGates,
  documentsFrom,
  type FlowPattern,
  patternOfRun,
} from "@/server/domain/flow-pattern";
import {
  documentCap,
  GATE_DOCUMENTS,
  type GateDocument,
  limitsWhileWriting,
  validateRedoNote,
} from "@/server/domain/gate-document";
import { workTreeOwnerId } from "@/server/domain/run";
import { stageLimitsOf } from "@/server/domain/stage-limits";
import type { FieldError } from "@/server/domain/validation";
import { keepsRecording } from "@/server/domain/work-item";

// 文書の門で止めた一時停止の理由。
type GateReviewReason = (typeof GATE_DOCUMENTS)[GateDocument]["reviewReason"];

export type RedoGateDocument = (
  document: GateDocument,
  workItemId: string,
  runId: string,
  input: {
    readonly digest: string;
    readonly note: string;
    /** 注文を送った入口。注文と一緒に残す。 */
    readonly entry: DecisionEntry;
  },
) => Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        "not_found" | "conflict" | "worktree_missing" | "unaffordable";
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
const UNAFFORDABLE = { ok: false, reason: "unaffordable" } as const;

/**
 * 人が、要件か設計の門で止めた実行の文書を、注文を添えて書き直させるユースケースを作る。
 *
 * 文書は、引数で選ぶ(`GateDocument`)。やり直しの決まりは、要件と設計で同じである。
 * 注文は前後の空白を除き、空か上限を超えたら `invalid` にする(`validateRedoNote`)。
 * 画面が見せた文書の指紋(`digest`)が、今の文書の指紋と違えば `conflict` にする。見ていない文書について、やり直させないため。
 * 止まっているのは、その文書の門か、パターンでその後の文書の門である。要件のやり直しは、設計の門でも頼める。
 * その文書の門では、実行の文書を、人がまだ承認していないこと。後の文書の門では、流れのいちばん新しい文書を、人が承認してあること。
 * 門をまとめた流れ(`combinesGates`)の設計の門では、承認していない要件のやり直しも受ける。
 * タスクが一時停止でないか、実行が止まる理由の一時停止でないか、文書の記録がないか、「再開」を押してあるか、
 * この流れで頼めるやり直しの上限(設定の `gateRedoLimit`)に達しているか、作業のフォルダがなければ `conflict` にする。
 * 上限は、前の文書を書き直した後は、その新しい版の後に頼んだ分だけを数える(`currentRedosOf`)。
 * 作業のフォルダがないときは `worktree_missing` にする。やり直しの実行が、同じ名前の失敗になるため。
 * 今の設定の金額か時間の上限(タスクの効いているプロダクトが上書きしていれば、その値)が、文書の予備に足りないときは `unaffordable` にする(入口が、文書ごとの理由の名前にする)。新しい実行が、文書を始められずに失敗になるため。
 * 新しい実行は、パターンでその後の文書も書くので、その後の文書の予備も合わせて確かめる(`limitsWhileWriting`)。
 * どちらも、前の実行には触れない。人は、承認するか、設定を直してやり直すか、中止できる。
 * 作業のフォルダを確かめた後に、タスクと実行と文書を読み直してから書く(`approve-gate-document.ts` と同じ形)。待つ間に承認、中止、ほかのやり直しがあれば `conflict`。
 * 文書は実行ごとに1件で書き換えないので、やり直しは新しい実行を足し、前の実行を終える(`WorkItemRepository.redoGate`)。
 * 新しい実行は、前の実行の作業のフォルダとブランチを使い、文書の段階から始める。「再開」を押した一時停止として足すので、
 * 着手の確かめが、ほかの再開と同じに、枠が空いたら始める。書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps タスク、実行、要件と設計、やり直しの保存先、git の ports、実行の場所の置き場、時刻と ID の ports、着手を確かめさせる関数。
 * @returns 文書、タスクと実行の ID、見せた文書の指紋と注文を受け取り、成功か理由を返す関数。
 */
export function createRedoGateDocument(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "redoGate">;
  readonly runs: Pick<RunRepository, "findById" | "countByWorkItem">;
  readonly runDesigns: Pick<
    RunDesignRepository,
    "findByRun" | "findLatestOfFlow"
  >;
  readonly runRequirements: Pick<
    RunRequirementsRepository,
    "findByRun" | "findLatestOfFlow"
  >;
  readonly designRedos: Pick<GateRedoRepository, "listInFlow">;
  readonly requirementsRedos: Pick<GateRedoRepository, "listInFlow">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** タスクのプロダクトの、実行の上限の上書きを読む。 */
  readonly products: Pick<ProductRepository, "findRunLimits">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly onMayStart: () => void;
}): RedoGateDocument {
  // タスクと止めた実行と文書を読み、やり直せるかを決める。やり直せるなら、実行と、着手のコミットを返す。
  function redoable(
    document: GateDocument,
    workItemId: string,
    runId: string,
    digest: string,
  ):
    | {
        readonly ok: true;
        readonly run: Run;
        readonly startSha: string;
        readonly pattern: FlowPattern;
        readonly pauseReason: GateReviewReason;
        readonly productId: string | null;
      }
    | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    // 止まっているのが、その文書の門か、パターンでその後の文書の門で、人が見た文書(`digest`)のやり直しだけを受ける。
    const pattern = patternOfRun(run, item.kind);
    const gate = redoableGateOf(
      deps,
      run,
      pattern,
      document,
      combinesGates(pattern, item.patternChosenBy ?? null),
    );
    if (
      item.status !== "paused" ||
      run.startSha === null ||
      gate === undefined ||
      gate.digest !== digest
    ) {
      return CONFLICT;
    }
    return {
      ok: true,
      run,
      startSha: run.startSha,
      pattern,
      pauseReason: gate.pauseReason,
      productId: item.effectiveProductId,
    };
  }

  return async (document, workItemId, runId, input) => {
    const note = validateRedoNote(input.note);
    if (!note.ok) return { ok: false, reason: "invalid", errors: note.errors };
    const first = redoable(document, workItemId, runId, input.digest);
    if (!first.ok) return first;
    // 新しい実行は、費用と時間を0から数える。今の設定が、文書の上限と予備を払えなければ、前の実行に触れずに断る。
    // 払えないまま書くと、新しい実行が失敗にして、承認できる文書と注文が、タスクの失敗の中に消えるため。
    // やり直しの実行は、やり直す文書と、パターンでその後の文書を書く(`documentsWrittenBy`)ので、その後の文書の予備も払えるかを見る。
    const [, ...after] = documentsFrom(first.pattern, document);
    // 上限は、新しい実行が始めるときに読む値と同じく、タスクのプロダクトの上書きを重ねる(`readRunSettings`)。
    const settings = readRunSettings(deps, first.productId);
    const own = stageLimitsOf(settings)[document];
    const cap = documentCap(limitsWhileWriting(document, after, own), {
      spent: { costUsd: 0, activeMs: 0 },
      left: {
        budgetUsd: settings.budgetUsd,
        timeMs: settings.timeLimitMinutes * MS_PER_MINUTE,
      },
    });
    if (cap.kind === "short") return UNAFFORDABLE;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return WORKTREE_MISSING;
    // 作業のフォルダを確かめて待つ間に、承認、中止、止め直し、ほかのやり直しが入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = redoable(document, workItemId, runId, input.digest);
    if (!again.ok) return CONFLICT;
    const { run, startSha, pattern, pauseReason } = again;
    const now = deps.clock.now();
    const redoRunId = deps.ids.generate();
    const written = deps.workItems.redoGate({
      document,
      previousRunId: run.id,
      pauseReason,
      run: {
        id: redoRunId,
        workItemId,
        attempt: deps.runs.countByWorkItem(workItemId) + 1,
        repository: run.repository,
        repositoryId: run.repositoryId ?? null,
        branch: run.branch,
        startedAt: now,
        extensionRepository: run.extensionRepository,
        extensionSha: run.extensionSha,
        // 止めた実行のパターンを引き継ぐ。文書の門で止まる実行は、パターンを持って始めている。
        pattern,
        // 署名は、止めた実行から写さず、今の設定の値にする。
        commitSignature: deps.settings.get().commitSignature,
        // 録画の入切は、着手したときの値を、終わるまで使う。
        recording: keepsRecording(run),
        continuesRunId: workTreeOwnerId(run),
        startSha,
        defaultBranch: run.defaultBranch,
      },
      note: note.value,
      entry: input.entry,
      change: {
        at: now,
        actor: "human",
        reason: GATE_DOCUMENTS[document].redone,
        runId: redoRunId,
      },
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
