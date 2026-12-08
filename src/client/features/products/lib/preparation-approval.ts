import type { PreparationSummary } from "@/client/features/products/api/products-api";
import type { ApprovalConfig } from "@/shared/api-types";

type AwaitingApproval = Extract<
  PreparationSummary,
  { kind: "awaiting_approval" }
>;

/**
 * ダイアログを開いたときの、初めの値を決める。保存した承認があればそれ、なければ案のコマンドにする。
 *
 * @param preparation 承認待ちのリポジトリの準備の表示の値。
 * @returns 初めの値。
 */
export function initialApproval(
  preparation: Pick<AwaitingApproval, "draft" | "approval">,
): ApprovalConfig {
  const source = preparation.approval ?? {
    setup: preparation.draft.setup.map((command) => command.run),
    checks: preparation.draft.checks,
    prTemplate: preparation.draft.prTemplate,
    protectedPaths: preparation.draft.protectedPaths,
  };
  return {
    setup: [...source.setup],
    checks: source.checks.map(({ name, run }) => ({ name, run })),
    prTemplate: source.prTemplate,
    protectedPaths: [...source.protectedPaths],
  };
}
