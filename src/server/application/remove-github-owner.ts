import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";

type RemoveGithubOwnerResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type RemoveGithubOwner = (id: string) => RemoveGithubOwnerResult;

/**
 * GitHub の owner を外すユースケースを作る。
 *
 * 論理削除はせず、行を消す。owner は、どこからも参照されないため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、なければ `not_found` を返す関数。
 */
export function createRemoveGithubOwner(deps: {
  readonly owners: GithubOwnerRepository;
}): RemoveGithubOwner {
  return (id) =>
    deps.owners.remove(id) ? { ok: true } : { ok: false, reason: "not_found" };
}
