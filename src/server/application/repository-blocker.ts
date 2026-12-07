import type {
  RepoConfigIssues,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import type {
  DraftFailureKind,
  PreparationView,
} from "@/server/domain/repository-preparation";

/**
 * リポジトリの単位で、そのリポジトリを使う作業項目のすべてを着手できなくしているもの。
 *
 * `access` は、GitHub で最後に確かめた結果が、使ってはいけないこと。結果は、確かめた時刻を持つ。`invalid_config` は、既定のブランチの設定のファイルが、形に合わないこと。
 * 作業項目の側の着手できない理由(`start-blocker.ts`)と、同じ原因を指す。行は、それを作業項目より先に出す。
 */
export type RepositoryBlocker =
  | {
      readonly kind: "access";
      readonly reason: RepositoryDenial;
      /** その結果を GitHub で確かめた時刻。結果は使い回さないので、古いことがある。 */
      readonly checkedAt: Date;
    }
  | { readonly kind: "invalid_config"; readonly issues: RepoConfigIssues };

/**
 * 行に出す、リポジトリの単位の着手できない理由を決める。
 *
 * 新しく GitHub には問い合わせない。保存した最後の確かめの結果と、設定のファイルの確かめの記憶だけを読む。
 * 使ってはいけない結果を先に出す。使えないリポジトリの設定のファイルは、直しても進まないため。
 *
 * @param input 最後にリポジトリを GitHub で確かめた結果(まだなければ null)と、設定のファイルの最後に読んだ結果(まだなければ undefined)。
 * @returns 着手できない理由。なければ null。
 */
export function repositoryBlocker(input: {
  readonly check: RepositoryCheck | null;
  readonly config: RepoConfigRead | undefined;
}): RepositoryBlocker | null {
  const { check, config } = input;
  if (check !== null && check.result !== "ok") {
    return {
      kind: "access",
      reason: check.result,
      checkedAt: check.checkedAt,
    };
  }
  if (config?.kind === "invalid") {
    return { kind: "invalid_config", issues: config.issues };
  }
  return null;
}

// 案作りの失敗の種類のうち、リポジトリを使えない理由と同じもの。
// 名前が別のリポジトリのものになった(`access_renamed`)と、GitHub で確かめられなかった(`access_unchecked`)は、別の原因で、別の案内を持つので隠さない。
const DENIAL_FAILURES: ReadonlySet<DraftFailureKind> = new Set([
  "access_not_found",
  "access_owner_outside",
  "access_no_push",
  "access_archived",
]);

/**
 * 理由が出ているとき、同じことを言うリポジトリの準備の表示を隠す。同じ原因を、1つの行に2度出さないため。
 *
 * 使ってはいけない理由が出ているときは、使えないことで案作りが失敗した表示と、「案を作る」の表示を隠す。
 * 案を作る操作は、使えないままでは、同じ理由で失敗するだけであるため。
 *
 * @param blocker 行に出す、着手できない理由。
 * @param view リポジトリの準備の表示の値。
 */
export function preparationBehind(
  blocker: RepositoryBlocker | null,
  view: PreparationView | null,
): PreparationView | null {
  if (blocker?.kind !== "access") return view;
  if (view?.kind === "no_draft") return null;
  if (view?.kind === "failed" && DENIAL_FAILURES.has(view.failureKind)) {
    return null;
  }
  return view;
}
