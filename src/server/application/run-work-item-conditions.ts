import { conditionsPrompt } from "@/server/application/run-work-item-conditions-prompts";
import type {
  RunContext,
  RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import { findApprovedMeasure } from "@/server/application/split-parent-records";
import { delegatedMayChangeConditions } from "@/server/domain/change-request";
import { patternOfRun } from "@/server/domain/flow-pattern";

/** 会話が要約に置き換えられたセッションに、もう一度渡す、タスクの条件。 */
export type TaskConditions = {
  /** セッションの会話が、要約に置き換えられた回数を読む。 */
  readonly countSummaries: (sessionId: string) => Promise<number>;
  /** 渡す文を作る。渡すときにだけ呼ぶ。 */
  readonly text: () => string;
};

/**
 * 起動の頼みの前に、要るときだけ、タスクの条件を足す。
 *
 * `told` は、起動がセッションを始めたときに呼ぶ。呼ぶまでは、渡していないものとして、次の起動でもう一度足す。
 */
export type RemindConditions = <T extends { readonly prompt: string }>(
  request: T,
  sessionId: string | null,
) => Promise<{ readonly asked: T; readonly told: () => void }>;

/** 何も足さない。条件を渡し直さないセッションに使う。 */
export const REMIND_NOTHING: RemindConditions = async (request) => ({
  asked: request,
  told: () => {},
});

/**
 * 会話が要約に置き換えられたセッションの、次の起動の頼みに、タスクの条件を足すものを作る。
 *
 * タスクの説明と要件は、セッションの最初の頼みだけが渡す。Claude Code が、長い会話の古い部分を要約に置き換えると、受け入れ条件や、しないことが、要約から落ちることがあるためである。
 * 要約が起きるたびに、1回だけ足す。要約が起きていないセッションの頼みは、変えない。
 * 渡した回数は、流れを始めるたびに空から数えるので、再開の後にも、もう一度渡す。
 * 回数か条件を読めなければ、ログに残し、足さずに起動する。渡し直しは助けで、実行を止める理由にしないため。
 *
 * @param deps ログ。
 * @param input `runId` は、ログに書く実行の ID。`conditions` は渡す条件で、渡し直さない実行は null。
 * @returns 頼みに条件を足す関数。1つの実行の主のセッションと、上限を重ねたセッションが、同じものを使う。
 */
export function createConditionsReminder(
  deps: Pick<RunWorkItemDeps, "logError">,
  input: {
    readonly runId: string;
    readonly conditions: TaskConditions | null;
  },
): RemindConditions {
  const { conditions } = input;
  if (conditions === null) return REMIND_NOTHING;
  // 条件を渡した時点の、要約の回数。セッションごとに持つ。
  const toldAt = new Map<string, number>();
  return async (request, sessionId) => {
    if (sessionId === null) return REMIND_NOTHING(request, sessionId);
    try {
      const summaries = await conditions.countSummaries(sessionId);
      if (summaries <= (toldAt.get(sessionId) ?? 0)) {
        return REMIND_NOTHING(request, sessionId);
      }
      return {
        asked: {
          ...request,
          prompt: `${conditions.text()}\n\n${request.prompt}`,
        },
        told: () => toldAt.set(sessionId, summaries),
      };
    } catch (error) {
      deps.logError(
        `Failed to give the conditions of run ${input.runId} again after a summary:`,
        error,
      );
      return REMIND_NOTHING(request, sessionId);
    }
  };
}

/**
 * この実行の修正依頼で、利用者が判断を任せたエージェントが、守る条件を変えられるかを答える。
 *
 * 修正の実行でなければ、始めた依頼がないので、false である。
 *
 * @param deps 修正依頼の保存先と、設定。
 * @param runId 実行の ID。
 */
export function delegatedChangesConditionsOf(
  deps: Pick<RunWorkItemDeps, "changeRequests" | "settings">,
  runId: string,
): boolean {
  return delegatedMayChangeConditions(
    deps.changeRequests.findByRunId(runId)?.entries ?? [],
    deps.settings.get().mcpDocumentApproval,
  );
}

/**
 * 実行の主のセッションに渡し直す、タスクの条件を作る。PR を作る実行だけが持つ。
 *
 * 渡すのは、タスクのタイトルと説明と、人が承認した要件である(`conditionsPrompt`)。
 * 要約の回数は、実行の出力から数える。出力はファイルに残るので、一時停止から再開した実行も、前の要約に気づける。
 * 要件は、渡すときに読む。
 *
 * @param context 実行と、その保存先。
 * @returns 条件。調査とレビューの実行は null。
 */
export function taskConditionsOf({
  deps,
  run,
  runKind,
  item,
}: Pick<
  RunContext,
  "deps" | "run" | "runKind" | "item"
>): TaskConditions | null {
  switch (patternOfRun(run, item.kind)) {
    case "investigation":
    case "review":
      return null;
    case "implementation":
    case "design_first":
    case "requirements_first":
    case "requirements_design_first":
    case "setup":
      return {
        countSummaries: (sessionId) =>
          deps.workLog.countSummaries(run.id, sessionId),
        text: () =>
          conditionsPrompt(
            item,
            findApprovedMeasure(deps, run, item.id),
            () => deps.ids.generate(),
            runKind.kind === "revision",
            runKind.kind === "revision" &&
              delegatedChangesConditionsOf(deps, run.id),
          ),
      };
  }
}
