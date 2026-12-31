import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  FailedCheck,
  FixProblem,
} from "@/server/application/run-work-item-prompts";

/** 検証で見つかった問題。エージェントに直させる。 */
export type Problem = {
  readonly kind: "checks_failed" | "missing_trailer" | "conflict_unresolved";
  /** ファクトリーが書いた、問題の文。失敗の詳細に残す。 */
  readonly detail: string;
  /** 通らなかった検証。検証のコマンドが通らなかった問題だけが持つ。 */
  readonly check?: FailedCheck;
  /** 通らなかった検証が、整形の検証(`kind: "format"`)であること。整形の失敗だけの直しは、直しの上限に数えない。 */
  readonly format?: true;
  /**
   * ファクトリーが書いた、`check` の出力の後に添える文。`fix` はエージェントに渡す問題に、`detail` は失敗の詳細に入れる。
   * 問題がこの1つだけで、出力が空なら、失敗の詳細には入れない。
   */
  readonly note?: { readonly detail: string; readonly fix: string };
  /** エージェントに渡す問題。`detail` と違う形で渡すときだけ持つ。 */
  readonly fix?: FixProblem;
};

/** 検証に使った設定のうち、PR の本文の記録と、注意が必要な変更の印を決めるもの。 */
export type VerifiedConfig = Pick<RepoConfig, "checks" | "protectedPaths">;

/** 設定を読めなかった検証が返す、空の設定。問題を返すので、PR の段階には渡らない。 */
export const NO_CONFIG: VerifiedConfig = { checks: [], protectedPaths: [] };

/**
 * サービスを起こせなかった問題を作る。検証は流さずに、直させる。
 *
 * コマンドと出力は、リポジトリが決めた文なので、区切りの中だけで渡す。
 *
 * @param failed 通らなかったコマンドと、その出力の末尾。
 */
export function serviceProblem(failed: {
  readonly command: string;
  readonly output: string;
}): Problem {
  return {
    kind: "checks_failed",
    detail: "a service command failed, so the checks did not run:",
    check: {
      name: "services",
      output: `$ ${failed.command}\n${failed.output}`,
    },
  };
}
