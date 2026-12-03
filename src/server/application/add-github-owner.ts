import type { Clock } from "@/server/application/ports/clock";
import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import {
  type GithubOwnerWriteResult,
  writeGithubOwner,
} from "@/server/application/write-github-owner";

export type AddGithubOwner = (input: {
  readonly name: string;
}) => GithubOwnerWriteResult;

/**
 * GitHub の owner を登録するユースケースを作る。
 *
 * GitHub に実在するかは確かめない。リポジトリを登録するときに `gh` で分かるため。
 *
 * @param deps 保存先と、時刻と ID の ports。
 * @returns 登録したら ID を、名前が決まりに合わなければ `invalid` を、重複か上限なら `conflict` を返す関数。
 */
export function createAddGithubOwner(deps: {
  readonly owners: GithubOwnerRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddGithubOwner {
  return (input) => writeGithubOwner(deps, input.name, () => deps.clock.now());
}
