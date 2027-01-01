import { findDocument } from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import { workTreePath } from "@/server/application/run-paths";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import {
  type GivenAnswer,
  givenAnswersOf,
  type QuestionAnswer,
} from "@/server/domain/gate-answers";
import {
  documentApproved,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import {
  keepsRecording,
  type WorkItem,
  type WorkItemSource,
} from "@/server/domain/work-item";
import {
  childDescription,
  type DesignChild,
} from "@/server/domain/work-item-split";

export type ApproveGateDocument = (
  document: GateDocument,
  workItemId: string,
  runId: string,
  input: {
    readonly digest: string;
    /** 承認した入口。承認と一緒に、文書の行に残す。 */
    readonly entry: DecisionEntry;
    /** 設計の門で、要件がまだ承認されていないときに、画面が見せた要件の指紋。 */
    readonly requirementsDigest?: string | undefined;
    /** 設計の門で、要点の問いに人が選んだ答え。省くと、答えがない。 */
    readonly answers?: readonly QuestionAnswer[] | undefined;
    /** 設計の門で、承認する側が読んだ問いの数。省くと、確かめない。 */
    readonly questionCount?: number | undefined;
  },
) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

type ApprovalChange = NonNullable<StatusChange["approval"]>;
type RequirementsToApprove = Pick<
  RunRequirements,
  "runId" | "digest" | "openQuestions"
>;

// 状態と一緒に書く承認。一緒に承認する要件と、人の答えがあるときだけ、添える。
// 答えは、設計の行にすべてを、要件の行にその要件の点の分を書く。どちらの文書だけを読む所にも、答えが届くようにするため。
function approvalOf<D extends GateDocument>(
  document: D,
  { digest, entry }: { readonly digest: string; readonly entry: DecisionEntry },
  requirements: RequirementsToApprove | undefined,
  answers: readonly GivenAnswer[],
): ApprovalChange & { readonly document: D } {
  const ofRequirements = answers.filter(({ points }) =>
    points.some((point) => requirements?.openQuestions.includes(point)),
  );
  return {
    document,
    digest,
    entry,
    ...(answers.length === 0 ? {} : { answers }),
    ...(requirements === undefined
      ? {}
      : {
          requirements: {
            runId: requirements.runId,
            digest: requirements.digest,
            ...(ofRequirements.length === 0 ? {} : { answers: ofRequirements }),
          },
        }),
  };
}

// 分けたサブタスクの追加元。エージェントが承認した分は、MCP から足したタスクとして、足せる数の上限に数え、追加元にも出す。
// 承認そのものは、上限を超えても断らない。
const CHILD_SOURCE = {
  screen: "ui",
  phone: "phone",
  mcp: "mcp",
} as const satisfies Record<DecisionEntry, WorkItemSource>;

// 分けたサブタスクのパターンを選んだ理由。ファクトリーが決めた固定の文である。
const SPLIT_PATTERN_REASON =
  "設計で分けたサブタスクは、親で承認した要件と設計を引き継ぐので、実装から始めます。";

/**
 * 人が、要件か設計の門で止めた実行の「この要件で進める」「この設計で進める」を押すユースケースを作る。
 *
 * 文書は、引数で選ぶ(`GateDocument`)。承認の決まりは、要件と設計で同じである。
 * 画面が見せた文書の指紋(`digest`)が、今の文書の指紋と違えば `conflict` にする。見ていない文書を承認させないため。
 * タスクが一時停止でないか、実行が文書の門の理由(`requirements_review`、`design_review`)の一時停止でないか、文書の記録がなければ `conflict` にする。
 * 作業のフォルダがなければ `conflict` にする。再開しても `worktree_missing` で失敗するため。
 * 承認と「再開」を押した時刻がすでにあれば、何もせずに成功にする(2回押しても同じ)。
 * 作業のフォルダを確かめた後に、タスクと実行と文書を読み直してから書く。待つ間に中止か止め直しがあれば `conflict`。
 * 承認したら、承認した指紋と時刻と入口(`entry`)を文書の行に書き(1回だけ)、状態の履歴に理由 `requirements_approved` か `design_approved` で残す(状態は一時停止のまま)。
 * 同じトランザクションで「再開」を押した時刻も書く(押してあれば残す)。着手の確かめが、ほかの再開と同じく再開する。
 * 要件と設計の門をまとめた流れでは、設計の門に着いたときに、要件の承認がまだない。
 * そのときは、画面が見せた要件の指紋(`requirementsDigest`)も受け取り、設計の承認と同じトランザクションで、要件も承認する。
 * 流れのいちばん新しい要件の指紋と違うか、送っていなければ `conflict` にする。見ていない文書を承認させないため。
 * 要件は、設計を書き直した実行では、前の実行の行にある。
 * 要点の問いに人が選んだ答え(`answers`)は、承認と同じトランザクションで書く。問いにない答えが混ざれば、`conflict` にする。
 * 承認する側が、読んだ問いの数(`questionCount`)を送れば、今の数と違うときも `conflict` にする。読んでいない問いを、答えないまま承認させないため。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * 設計の分ける案にサブタスクがあれば、実装へ進まずに、サブタスクに分ける(`approveSplit`)。
 * 承認、サブタスク、分割の行、親の実行の成功での終わり、親のサブタスクの完了待ちへの移りを、1つのトランザクションで書く。PR は作らない。
 * 作業のフォルダは使わないので、確かめず、すぐ片付ける予定にする。サブタスクの説明は、承認した要件と、分ける案から作る(`childDescription`)。
 * サブタスクに分けた後に同じ設計をもう一度押したときは、何もせずに成功にする(2回押しても同じ)。
 * 流れに承認した要件がなければ、サブタスクの受け持つ条件を書けないので、`conflict` にする。
 * サブタスクの一部だけを承認する入口はない。案ごとに承認するか、やり直すか、中止する。
 *
 * @param deps タスク、実行、要件と設計と分割の保存先、git の ports、実行の場所の置き場、ID と時刻の ports、着手を確かめさせる関数。
 * @returns 文書、タスクと実行の ID、見せた文書の指紋(と、まとめた門の要件の指紋)を受け取り、成功か理由を返す関数。
 */
export function createApproveGateDocument(deps: {
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "setStatus" | "approveSplit"
  >;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly runRequirements: Pick<
    RunRequirementsRepository,
    "findByRun" | "findLatestOfFlow"
  >;
  readonly splits: Pick<WorkItemSplitRepository, "findByParent">;
  readonly idGenerator: IdGenerator;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApproveGateDocument {
  // 設計の承認と一緒に承認する要件。承認する要件がなければ `pending` は undefined。
  // 送られた指紋が今の要件と違うか、承認のない要件の指紋が送られていなければ、承認させない。
  function requirementsToApprove(
    run: Run,
    digest: string | undefined,
  ):
    | { readonly ok: true; readonly pending: RequirementsToApprove | undefined }
    | { readonly ok: false } {
    const latest = deps.runRequirements.findLatestOfFlow(workTreeOwnerId(run));
    if (digest !== undefined && latest?.digest !== digest) return { ok: false };
    if (latest === undefined || documentApproved(latest)) {
      return { ok: true, pending: undefined };
    }
    return digest === undefined ? { ok: false } : { ok: true, pending: latest };
  }

  // 画面が送った答えに、要点の問いと、元の点を添える。
  // 問いにない答えが混ざるか、読んだ問いの数と違えば undefined。要点は、止まった後にも足されうる。
  function answersOf(
    document: GateDocument,
    runId: string,
    { answers = [], questionCount }: Parameters<ApproveGateDocument>[3],
  ): readonly GivenAnswer[] | undefined {
    const questions =
      (document === "design"
        ? deps.runDesigns.findByRun(runId)?.overview?.questions
        : undefined) ?? [];
    return questionCount !== undefined && questionCount !== questions.length
      ? undefined
      : givenAnswersOf(questions, answers);
  }

  // タスクと止めた実行と文書を読み、承認できるかを決める。承認できるなら、実行と、承認済みかと、一緒に承認する要件を返す。
  function approvable(
    document: GateDocument,
    workItemId: string,
    runId: string,
    input: Parameters<ApproveGateDocument>[3],
  ):
    | {
        readonly ok: true;
        readonly run: Run;
        readonly approved: boolean;
        readonly requirements: RequirementsToApprove | undefined;
        readonly answers: readonly GivenAnswer[];
      }
    | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    if (
      item.status !== "paused" ||
      run.result !== "paused" ||
      run.pauseReason !== GATE_DOCUMENTS[document].reviewReason
    ) {
      return CONFLICT;
    }
    const recorded = findDocument(deps, document, runId);
    if (recorded === undefined || recorded.digest !== input.digest) {
      return CONFLICT;
    }
    const approved = documentApproved(recorded);
    const answers = answersOf(document, runId, input);
    if (answers === undefined) return CONFLICT;
    if (document !== "design") {
      return { ok: true, run, approved, requirements: undefined, answers };
    }
    const together = requirementsToApprove(run, input.requirementsDigest);
    return together.ok
      ? { ok: true, run, approved, requirements: together.pending, answers }
      : CONFLICT;
  }

  // 分ける案のある設計を承認して、サブタスクに分ける。読んでから書くまで await を挟まない。
  function approveSplit(
    item: WorkItem,
    run: Run,
    children: readonly DesignChild[],
    approval: ApprovalChange & { readonly document: "design" },
  ):
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: "conflict" } {
    const requirements = deps.runRequirements.findLatestOfFlow(
      workTreeOwnerId(run),
    );
    if (requirements === undefined) return CONFLICT;
    const now = deps.clock.now();
    const written = deps.workItems.approveSplit({
      parentId: item.id,
      children: children.map((child) => ({
        item: {
          id: deps.idGenerator.generate(),
          title: child.title,
          kind: item.kind,
          description: childDescription({
            child,
            acceptanceCriteria: requirements.acceptanceCriteria,
          }),
          productId: item.productId,
          repository: item.repository,
          // 追加元は、承認した入口にする。元の Issue は、親だけが持つ。
          source: CHILD_SOURCE[approval.entry],
          status: "todo",
          causedBy: null,
          startAfter: null,
          // 画面を変えるのはサブタスクなので、親で選んだ値を引き継ぐ。
          recording: keepsRecording(item),
          // サブタスクは、親で承認した要件と設計を引き継ぐので、実装から始める。判断の印も書き、判断し直させない。
          pattern: "implementation",
          patternChosenBy: "factory",
          patternReason: SPLIT_PATTERN_REASON,
          patternHardToUndo: null,
          patternJudgedAt: now,
          createdAt: now,
          updatedAt: now,
        },
        order: child.order,
        dependsOn: child.dependsOn,
        criteria: child.criteria,
      })),
      change: {
        at: now,
        actor: "human",
        reason: "design_split",
        runId: run.id,
        approval,
        // 親の実行は、実装に進まず、PR を作らずに終える。
        run: {
          result: "succeeded",
          finishedAt: now,
          pauseReason: null,
          resumeRequestedAt: null,
        },
        // 作業のフォルダとブランチは使わないので、すぐ片付ける。
        cleanup: {
          kind: "schedule",
          cleanup: {
            runId: workTreeOwnerId(run),
            repository: run.repository,
            branch: run.branch,
            removeRunFolder: false,
            dueAtMs: now.getTime(),
          },
        },
        withdrawRequests: true,
      },
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  }

  // サブタスクに分けた後に、同じ設計を、同じ指紋でもう一度押したか。
  function alreadySplit(workItemId: string, runId: string, digest: string) {
    const split = deps.splits.findByParent(workItemId);
    return (
      split !== undefined &&
      split.runId === runId &&
      split.approvedDigest === digest
    );
  }

  return async (document, workItemId, runId, input) => {
    if (
      document === "design" &&
      alreadySplit(workItemId, runId, input.digest)
    ) {
      return OK;
    }
    const first = approvable(document, workItemId, runId, input);
    if (!first.ok) return first;
    if (document === "design" && !first.approved) {
      const design = deps.runDesigns.findByRun(runId);
      const item = deps.workItems.findById(workItemId);
      const children = design?.split?.children ?? [];
      if (design !== undefined && item !== undefined && children.length > 0) {
        return approveSplit(
          item,
          first.run,
          children,
          approvalOf("design", input, first.requirements, first.answers),
        );
      }
    }
    if (first.approved && first.run.resumeRequestedAt !== null) return OK;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return CONFLICT;
    // 作業のフォルダを確かめて待つ間に、中止、止め直し、ほかの承認が入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = approvable(document, workItemId, runId, input);
    if (!again.ok) return CONFLICT;
    const { run } = again;
    if (again.approved && run.resumeRequestedAt !== null) return OK;
    const now = deps.clock.now();
    // 状態は一時停止のまま、承認と、履歴の1行と、実行の変更を、1つのトランザクションで書く。
    // 承認は、文書の行に1回だけ書く。すでにあれば、承認は書かず、続きの「再開」の記録だけを書く。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: GATE_DOCUMENTS[document].approved,
      runId: run.id,
      run: { resumeRequestedAt: run.resumeRequestedAt ?? now },
      ...(again.approved
        ? {}
        : {
            approval: approvalOf(
              document,
              input,
              again.requirements,
              again.answers,
            ),
          }),
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
