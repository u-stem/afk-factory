import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { ProductStageExtensions } from "@/server/domain/extension";
import type { ExtensionIssue } from "@/server/domain/extension-issue";

/**
 * プロダクトの拡張リポジトリを、あるコミットの時点から読んだ結果。
 *
 * 読めない部品や、形の合わない部品は、捨てずに、壊れているものとして返す。
 * リポジトリの拡張と違い、人が1人で書く場所なので、黙って抜けると、決まりが消えるため。
 */
export type ProductStageRead =
  | { readonly ok: true; readonly stage: ProductStageExtensions }
  /** `issues` は、見つかったすべての誤りの場所。上限での絞りは、受け取る側が行う(`boundIssues`)。 */
  | { readonly ok: false; readonly issues: readonly ExtensionIssue[] };

/** 複製の中のコミットから、プロダクトの拡張を読む。複製は、先に `sync` してあること。 */
export type ReadProductStage = (
  git: GitWorkspace,
  fullName: string,
  sha: string,
) => Promise<ProductStageRead>;
