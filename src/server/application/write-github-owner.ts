import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import {
  GITHUB_OWNER_LIMIT,
  type GithubOwnerFieldError,
  OWNER_ALREADY_REGISTERED,
  OWNER_LIMIT_REACHED,
  validateGithubOwnerName,
} from "@/server/domain/github-owner";

/**
 * owner を書いた結果。
 *
 * `invalid` は名前の決まりの誤りで、API は 400 で返す。
 * `conflict` は、登録済みの owner とのぶつかりと、上限に達していること。今の状態とのぶつかりなので、API は 409 で返す。
 */
export type GithubOwnerWriteResult =
  | { readonly ok: true; readonly value: { readonly id: string } }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "conflict";
      readonly errors: readonly GithubOwnerFieldError[];
    };

/**
 * owner の名前を確かめ、新しい ID で保存する。追加と「元に戻す」の両方のユースケースが使う。
 *
 * @param deps 保存先と ID の ports。
 * @param name 利用者が入力した名前か、外す前の名前。
 * @param createdAt 登録の時刻を返す関数。名前が決まりに合ってから呼ぶ。
 * @returns 保存したら新しい ID を、名前が決まりに合わなければ `invalid` を、重複か上限なら `conflict` を返す。
 */
export function writeGithubOwner(
  deps: {
    readonly owners: GithubOwnerRepository;
    readonly idGenerator: IdGenerator;
  },
  name: string,
  createdAt: () => Date,
): GithubOwnerWriteResult {
  // 決まりに合うと分かってから、ID と時刻を使う。合わない入力で ID を使い切らないため。
  const checked = validateGithubOwnerName(name);
  if (!checked.ok) {
    return { ok: false, reason: "invalid", errors: checked.errors };
  }
  const owner = {
    id: deps.idGenerator.generate(),
    name: checked.value,
    createdAt: createdAt(),
  };
  const written = deps.owners.add(owner, GITHUB_OWNER_LIMIT);
  if (written === "added") return { ok: true, value: { id: owner.id } };
  return {
    ok: false,
    reason: "conflict",
    errors: [
      written === "already_registered"
        ? OWNER_ALREADY_REGISTERED
        : OWNER_LIMIT_REACHED,
    ],
  };
}
