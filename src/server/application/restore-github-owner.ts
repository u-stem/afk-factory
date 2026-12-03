import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import {
  type GithubOwnerWriteResult,
  writeGithubOwner,
} from "@/server/application/write-github-owner";

export type RestoreGithubOwner = (input: {
  readonly name: string;
  readonly createdAt: Date;
}) => { readonly ok: true } | Extract<GithubOwnerWriteResult, { ok: false }>;

/**
 * 外した owner を、外す前の登録の時刻で登録し直すユースケースを作る。「元に戻す」で使う。
 *
 * 一覧は登録の時刻の順なので、外す前の時刻で書けば、元の位置に戻る。新しい時刻で書くと、戻した owner が一覧の末尾に移ってしまう。ID は新しくなる。
 * 重複と上限は、追加と同じく確かめる。外してから戻すまでに、別のタブで登録されることがあるため。
 *
 * @param deps 保存先と ID の ports。
 * @returns 登録したら成功を、名前が決まりに合わなければ `invalid` を、重複か上限なら `conflict` を返す関数。
 */
export function createRestoreGithubOwner(deps: {
  readonly owners: GithubOwnerRepository;
  readonly idGenerator: IdGenerator;
}): RestoreGithubOwner {
  return (input) => {
    const written = writeGithubOwner(deps, input.name, () => input.createdAt);
    if (written.ok) return { ok: true };
    return written;
  };
}
