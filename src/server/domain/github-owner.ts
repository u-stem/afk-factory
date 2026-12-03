import type { Result } from "@/server/domain/validation";

// GitHub のユーザー名と組織名の決まり。英数字とハイフン(先頭はハイフン以外)で 39 文字まで。
// リポジトリの `owner/name` の owner も、同じ決まりで確かめる(repository.ts)。
const OWNER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/**
 * 登録できる owner の数の上限。
 *
 * 名前だけの入力では、owner ごとに `gh` を同時に動かす。数を抑え、問い合わせ全体の締め切りに収めるため。
 */
export const GITHUB_OWNER_LIMIT = 10;

/**
 * owner の名前が受け付けられない理由。API の 400 と 409 の本文に、そのまま載る。
 *
 * `already_registered` は、大文字小文字を区別せずに同じ名前があること。`limit_reached` は、上限の数だけ登録してあること。
 */
export type GithubOwnerFieldError =
  | { readonly field: "name"; readonly code: "required" }
  | { readonly field: "name"; readonly code: "invalid_format" }
  | { readonly field: "name"; readonly code: "already_registered" }
  | {
      readonly field: "name";
      readonly code: "limit_reached";
      readonly max: number;
    };

/**
 * リポジトリを名前だけで登録したときに探す、GitHub のユーザーか組織。
 *
 * 名前は、利用者が入力した表記で持つ。GitHub に実在するかは確かめない。リポジトリを登録するときに `gh` で分かるため。
 */
export type GithubOwner = {
  readonly id: string;
  readonly name: string;
  /** 登録した時刻。一覧はこの順に並ぶ。 */
  readonly createdAt: Date;
};

/** 大文字小文字を区別せずに、同じ名前の owner があること。 */
export const OWNER_ALREADY_REGISTERED: GithubOwnerFieldError = {
  field: "name",
  code: "already_registered",
};

/** 上限の数だけ、owner を登録してあること。 */
export const OWNER_LIMIT_REACHED: GithubOwnerFieldError = {
  field: "name",
  code: "limit_reached",
  max: GITHUB_OWNER_LIMIT,
};

/**
 * GitHub のユーザー名か組織名の形かを返す。
 *
 * @param text 確かめる文字列。前後の空白は除かない。
 */
export function isGithubOwnerName(text: string): boolean {
  return OWNER_NAME.test(text);
}

/**
 * owner の名前を、決まりに合うか確かめてから揃える。
 *
 * 前後の空白を除く。大文字小文字は、入力のまま残す。
 * 登録済みの owner との重複は、ここでは見ない。保存先の一意の制約が受け持つ。
 *
 * @param input 利用者が入力した名前。
 * @returns 決まりに合えば揃えた名前を、合わなければ理由を返す。
 */
export function validateGithubOwnerName(
  input: string,
): Result<string, GithubOwnerFieldError> {
  const name = input.trim();
  if (name === "") {
    return { ok: false, errors: [{ field: "name", code: "required" }] };
  }
  if (!isGithubOwnerName(name)) {
    return { ok: false, errors: [{ field: "name", code: "invalid_format" }] };
  }
  return { ok: true, value: name };
}
