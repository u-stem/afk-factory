import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import {
  GITHUB_OWNER_LIMIT,
  type GithubOwner,
} from "@/server/domain/github-owner";

export type ListGithubOwners = () => {
  readonly owners: readonly GithubOwner[];
  readonly limit: number;
};

/**
 * GitHub の owner の一覧を返すユースケースを作る。
 *
 * 上限も返す。画面は、上限に達したら入力欄を無効にするが、決まりの値を画面に書かないため。
 *
 * @param deps 保存先。
 * @returns 登録した順の owner と、登録できる数の上限を返す関数。
 */
export function createListGithubOwners(deps: {
  readonly owners: GithubOwnerRepository;
}): ListGithubOwners {
  return () => ({ owners: deps.owners.list(), limit: GITHUB_OWNER_LIMIT });
}
