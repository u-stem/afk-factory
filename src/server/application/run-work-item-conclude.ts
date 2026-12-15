import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { RunChanges } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RunContext } from "@/server/application/run-work-item-context";
import { isCleanAudit } from "@/server/domain/audit-verdict";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { ReviewReport } from "@/server/domain/pull-request-review";

/**
 * 結果の文(調査報告かレビュー報告)を書いて終える。調査とレビューの流れが共に使う。次の順に行う。
 * 1. 作業のフォルダに、コミットか編集が残っていれば、差分を patch に残す。ローカルにだけ残し、push はしない。読むだけのレビュー(`read_only`)は、書く道具を持たないので、確かめず、残さない
 * 2. 実行の成功と、報告と、作業項目の進行中から確認待ちへの移り変わりと、作業のフォルダの片付けの予定を、1つのトランザクションで書く
 * 3. 作業のフォルダと、ローカルのブランチを消す。消せたら、片付けの予定を取り出す。消せなければ、予定が残り、片付けの回が消す
 * 追加元が `audit` の調査の報告が「問題なし」(`isCleanAudit`)なら、2 で確認待ちを通らず、進行中から完了へ直に移す。履歴は、ファクトリーが移したもので、理由は `audit_clean`。ほかは確認待ちである。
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
  // ここから書き終えるまで、一時停止と中止を受けない。報告を書いた後に、作業項目を止めないため。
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
  // 実行と作業項目は、1つのトランザクションで移す。間で止まると、報告を持つ実行だけが終わり、作業項目が進行中のまま残るため。
  // 「問題なし」の監査は、確認待ちを通さず、同じトランザクションで完了にする。確認待ちを通すと、人の出番に出てから消えるため。
  // 作業項目が先に動かされていれば、報告は実行に残し、そのことだけを書く。
  const change: Omit<StatusChange, "reason"> = {
    at: finishedAt,
    actor: "factory",
    runId: run.id,
    run: succeeded,
    cleanup: { kind: "schedule", cleanup },
  };
  const moved =
    "report" in result &&
    context.item.source === "audit" &&
    isCleanAudit(result.report)
      ? deps.workItems.finish(run.workItemId, "running", "done", {
          ...change,
          reason: "audit_clean",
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
  // 報告は書いてあるので、片付けに失敗しても、実行は成功のまま残す。消せなければ、予定が残り、片付けの回がまた試す。
  try {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
    deps.cleanups.take(run.id);
  } catch {
    // 予定を残す。
  }
}
