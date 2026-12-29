import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { RunChanges } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RunContext } from "@/server/application/run-work-item-context";
import {
  type AuditDefectFinding,
  type AuditSighting,
  readAuditDefects,
  readAuditFindings,
} from "@/server/domain/audit-attribution";
import {
  isCleanAudit,
  isFactoryOnlyAudit,
} from "@/server/domain/audit-verdict";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { ReviewReport } from "@/server/domain/pull-request-review";

/**
 * 結果の文(調査報告かレビュー報告)を書いて終える。調査とレビューの流れが共に使う。次の順に行う。
 * 1. 作業のフォルダに、コミットか編集が残っていれば、差分を patch に残す。ローカルにだけ残し、push はしない。読むだけのレビュー(`read_only`)は、書く道具を持たないので、確かめず、残さない
 * 2. 実行の成功と、報告と、タスクの進行中から確認待ちへの移り変わりと、作業のフォルダの片付けの予定を、1つのトランザクションで書く。追加元が `audit` で、次のどちらかなら、確認待ちでなく、進行中から完了へ移す
 *    - 報告が「問題なし」(`isCleanAudit`)。理由は `audit_clean`
 *    - 報告の指摘が、ファクトリーの側だけで、すべて提案に結び付いた(`isFactoryOnlyAudit`)。理由は `audit_recorded`
 *    追加元が `audit` の報告は、指摘が提案に当たった記録(`readAuditFindings`)と、見つけたコードの不具合(`readAuditDefects`)も、同じトランザクションで書き直す。確認待ちに回る監査も、完了になる監査も、同じ所を通る
 * 3. 作業のフォルダと、ローカルのブランチを消す。消せたら、片付けの予定を取り出す。消せなければ、予定が残り、片付けの回が消す
 * 2 の後に落ちても、片付けの予定が残るので、作業のフォルダは、片付けの回が消す。
 * 2 に入る前に止められた流れは、何も書かずに抜ける。2 の後は、止められない。
 *
 * @param context 準備を終えた実行。
 * @param result 書く報告。調査は `report`、レビューは `reviewReport`。
 * @param note 報告の起動が失敗して、文で終えたときの、実行に残す印。なければ undefined。
 */
export async function concludeReported(
  context: RunContext,
  result:
    | { readonly report: InvestigationReport }
    | { readonly reviewReport: ReviewReport },
  note: string | undefined,
): Promise<void> {
  const { deps, run, stop, worktree, base } = context;
  stop.check();
  // 読むだけのレビューは、書く道具を持たない。PR の木に対して git を動かさず、patch も残さない。
  if (context.review?.mode !== "read_only") {
    // ブランチの先頭を SHA で1回読み、その SHA から、参照のない一時のリポジトリでコミットを数える。
    const tip = await deps.git.branchHead(worktree, run.branch);
    const committed =
      tip !== undefined &&
      (await deps.git.commitsBetween(run.repository, base, tip)).length > 0;
    if (committed || !(await deps.git.isClean(worktree))) {
      await deps.git.writePatch(
        worktree,
        base,
        `${deps.dirs.runs}/${run.id}/changes.patch`,
      );
    }
  }
  // ここから書き終えるまで、一時停止と中止を受けない。報告を書いた後に、タスクを止めないため。
  stop.enterCritical();
  const finishedAt = deps.clock.now();
  // 状態と同じトランザクションで書く。状態を移した後、消す前に落ちても、作業のフォルダとブランチが、片付けの回で消えるようにするため。
  const cleanup: RunCleanup = {
    runId: run.id,
    repository: run.repository,
    branch: run.branch,
    removeRunFolder: false,
    dueAtMs: finishedAt.getTime(),
  };
  // 報告の起動が失敗して、調査の文で終えたときは、そのことを実行に残す。成功の実行の `failureDetail` は、画面に出さない記録である。
  const succeeded: RunChanges = {
    result: "succeeded",
    ...result,
    finishedAt,
    ...(note === undefined ? {} : { failureDetail: note }),
  };
  // 監査の報告は、指摘が当たった提案を読む。読めない指摘は、数えず、数だけをログに残す。
  // 案の番号を読んでから書くまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、読んだ番号は書くときも実在する。
  const auditReading = readSightings(context, result);
  // 実行とタスクは、1つのトランザクションで移す。間で止まると、報告を持つ実行だけが終わり、タスクが進行中のまま残るため。
  // 「問題なし」の監査と、ファクトリーの側だけの指摘を案に記録した監査は、確認待ちを通さず、同じトランザクションで完了にする。確認待ちを通すと、人の出番に出てから消えるため。
  // タスクが先に動かされていれば、報告は実行に残し、そのことだけを書く。
  const change: Omit<StatusChange, "reason"> = {
    at: finishedAt,
    actor: "factory",
    runId: run.id,
    run: succeeded,
    cleanup: { kind: "schedule", cleanup },
    ...(auditReading === undefined
      ? {}
      : {
          auditSightings: auditReading.sightings,
          auditUnreadable: auditReading.unreadable,
          auditDefects: auditReading.defects,
        }),
  };
  const auditDoneReason = auditDoneReasonOf(result, auditReading);
  const moved =
    auditDoneReason !== undefined
      ? deps.workItems.finish(run.workItemId, "running", "done", {
          ...change,
          reason: auditDoneReason,
        })
      : deps.workItems.setStatus(run.workItemId, "running", "reported", {
          ...change,
          reason: "reported",
        });
  if (!moved) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: [note, "work item moved before the report was written"]
        .filter((line) => line !== undefined)
        .join("\n\n"),
    });
    // 状態が移らなかったので、予定は書かれていない。ここで足す。
    deps.cleanups.schedule(cleanup);
  }
  // 読めなかった指摘の数は、記録が書かれたときだけ、ログに残す。タスクが先に動かされていれば、何も書いていない。
  if (moved && auditReading !== undefined && auditReading.unreadable > 0) {
    deps.log(
      `Could not read the improvement proposal of ${auditReading.unreadable} finding(s) in the report of run ${run.id}`,
    );
  }
  // 報告は書いてあるので、片付けに失敗しても、実行は成功のまま残す。消せなければ、予定が残り、片付けの回がまた試す。
  try {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
    deps.cleanups.take(run.id);
  } catch {
    // 予定を残す。
  }
}

// 追加元が `audit` の調査の報告から、数える指摘と、コードの不具合を読む。それ以外の結果は、undefined を返し、何も書かせない。
function readSightings(
  context: RunContext,
  result:
    | { readonly report: InvestigationReport }
    | { readonly reviewReport: ReviewReport },
):
  | {
      readonly sightings: readonly AuditSighting[];
      readonly unreadable: number;
      readonly defects: readonly AuditDefectFinding[];
    }
  | undefined {
  if (!("report" in result) || context.item.source !== "audit")
    return undefined;
  const { findings } = result.report;
  return {
    ...readAuditFindings(findings, context.deps.auditProposals.numbers()),
    defects: readAuditDefects(findings),
  };
}

// 監査の報告を、確認待ちを通さずに完了にしてよいとき、その理由を返す。人に回すときは undefined。
// `auditReading` があるのは、追加元が `audit` の調査の報告だけである(`readSightings`)。
function auditDoneReasonOf(
  result:
    | { readonly report: InvestigationReport }
    | { readonly reviewReport: ReviewReport },
  auditReading: ReturnType<typeof readSightings>,
): "audit_clean" | "audit_recorded" | undefined {
  if (!("report" in result) || auditReading === undefined) return undefined;
  if (isCleanAudit(result.report)) return "audit_clean";
  return isFactoryOnlyAudit(result.report, auditReading)
    ? "audit_recorded"
    : undefined;
}
