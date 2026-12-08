import type { ApprovalSnapshot } from "@/client/hooks/use-approval-form";
import type { RunSetup } from "@/shared/api-types";

/**
 * 承認待ちの設定の案から、承認のダイアログが開いたときに固定するものを作る。
 *
 * 見せた実行と版を、承認を送る先にする。開いている間に状態が替わっても、見せた案だけを承認するため。
 * 初めの値は、人に見せている案のコマンドである。検証が通らずに戻った実行では、前の版の承認の中身が重なっているので、そこから直せる。
 * `prTemplate` と `protectedPaths` は、ダイアログで直せないので、案のまま持ち回る。
 *
 * @param runId 承認を待つ実行の ID。
 * @param setup 実行の、設定の案の記録。
 * @returns ダイアログが固定する、見せた実行と版、初めの値、`CLAUDE.md` を足すかの初めの値(案が持たなければ null)。
 */
export function setupApprovalSnapshot(
  runId: string,
  setup: RunSetup,
): ApprovalSnapshot {
  const { draft } = setup;
  return {
    shown: { preparationId: runId, version: setup.version },
    initial: {
      setup: draft.setup.map((command) => command.run),
      checks: draft.checks.map(({ name, run }) => ({ name, run })),
      prTemplate: draft.prTemplate,
      protectedPaths: [...draft.protectedPaths],
    },
    claudeMd: draft.claudeMd?.included ?? null,
  };
}
