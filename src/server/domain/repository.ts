import { isGithubOwnerName } from "@/server/domain/github-owner";
import type { Result } from "@/server/domain/validation";

type RepositoryErrorCode =
  | "required"
  | "invalid_format"
  | "gh_unavailable"
  | "gh_unauthenticated"
  | "gh_token_rejected"
  | "not_found"
  | "already_registered";

/**
 * リポジトリの入力が受け付けられない理由。API の本文に、そのまま載る。
 *
 * `not_found` は、GitHub にないか、読む権限がないこと。GitHub は、権限のない非公開のリポジトリを「ない」と返すので、分けない。
 * `gh_unauthenticated` は、gh のログインがないか、ログインのトークンが使えないこと。`gh auth login` で直る。
 * `gh_token_rejected` は、環境変数(`GH_TOKEN` か `GITHUB_TOKEN`)のトークンを GitHub が受け付けないこと。
 * gh は環境変数のトークンを優先し、`gh auth login` も断るので、分ける。
 * 作業項目の `FieldError` とは分ける(`ProductFieldError` と同じ理由)。
 */
export type RepositoryFieldError = {
  readonly field: "repository";
  readonly code: RepositoryErrorCode;
};

/** 同じプロダクトに、登録してあること。 */
export const ALREADY_REGISTERED: RepositoryFieldError = {
  field: "repository",
  code: "already_registered",
};

/** `owner/name` を GitHub に問い合わせた結果。成功なら、GitHub が返した正式な表記を持つ。 */
export type RepositoryLookupResult =
  | { readonly ok: true; readonly fullName: string }
  | {
      readonly ok: false;
      readonly reason:
        | "gh_unavailable"
        | "gh_unauthenticated"
        | "gh_token_rejected"
        | "not_found";
    };

/** 新しく登録するリポジトリ。`fullName` は、GitHub が返した正式な表記。 */
export type NewRepository = {
  readonly id: string;
  readonly productId: string;
  readonly fullName: string;
  readonly createdAt: Date;
};

// GitHub の名前の決まり。name は英数字、`.`、`_`、`-` で 100 文字まで。`.` と `..` だけの名前は、下で別に弾く。
// owner の決まりは github-owner.ts にある。
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

// GitHub のホストの URL。スキームとホストは大文字小文字を区別しない。
const HTTPS_URL = /^https:\/\/github\.com\/(.+)$/i;
const SSH_URL = /^git@github\.com:(.+)$/i;

function failure(
  code: RepositoryErrorCode,
): Result<string, RepositoryFieldError> {
  return { ok: false, errors: [{ field: "repository", code }] };
}

// URL の形なら、ホストの後ろの `owner/name` の部分を取り出す。どちらの URL でもなければ、そのまま返す。
// https の URL は、末尾の `/` と `.git` を除く。ssh の URL は、末尾の `.git` を除く。
function pathOf(text: string): string {
  const https = HTTPS_URL.exec(text)?.[1];
  if (https !== undefined)
    return https.replace(/\/$/, "").replace(/\.git$/, "");
  const ssh = SSH_URL.exec(text)?.[1];
  if (ssh !== undefined) return ssh.replace(/\.git$/, "");
  return text;
}

function isValidName(name: string): boolean {
  return NAME.test(name) && name !== "." && name !== "..";
}

/**
 * 入力から、GitHub のリポジトリの `owner/name` を取り出す。
 *
 * 前後の空白を除いてから、`owner/name`、`https://github.com/owner/name`、`git@github.com:owner/name.git` の形を受ける。
 * GitHub 以外のホストは受けない。大文字小文字は、入力のまま残す。正式な表記は、GitHub に問い合わせて決める。
 * `gh` を呼ぶ前に使う。形の合わない入力を、`gh` の引数に渡さないため。
 *
 * @param input 利用者が入力した文字列。
 * @returns 取り出した `owner/name`。空なら `required`、どの形にも合わなければ `invalid_format` を返す。
 */
export function parseRepositoryReference(
  input: string,
): Result<string, RepositoryFieldError> {
  const text = input.trim();
  if (text === "") return failure("required");
  const [owner, name, ...rest] = pathOf(text).split("/");
  if (
    owner === undefined ||
    name === undefined ||
    rest.length > 0 ||
    !isGithubOwnerName(owner) ||
    !isValidName(name)
  ) {
    return failure("invalid_format");
  }
  return { ok: true, value: `${owner}/${name}` };
}

/**
 * 正式な表記の `owner/name` だけを受ける。URL や前後の空白は受けない。
 *
 * 「元に戻す」で、外す前に確かめ済みの値を登録し直すときと、`gh` が返した値を確かめるときに使う。
 *
 * @param text 確かめる文字列。
 * @returns `owner/name` の形ならそのまま、そうでなければ `invalid_format` を返す。
 */
export function validateFullName(
  text: string,
): Result<string, RepositoryFieldError> {
  const parsed = parseRepositoryReference(text);
  return parsed.ok && parsed.value === text
    ? parsed
    : failure("invalid_format");
}

/**
 * GitHub に問い合わせた結果から、登録してよいかを判断する。
 *
 * 同じプロダクトに登録済みかは、ここでは見ない。保存先の一意の制約が受け持つ。
 * アーカイブ済みのリポジトリも登録できる。作業できるかは、使うときに確かめる。
 *
 * @param lookup 問い合わせの結果。
 * @returns 登録する正式な名前か、入力の欄のエラー。`gh` が `owner/name` の形でない値を返したときは、`gh_unavailable` にする。
 */
export function judgeRepositoryLookup(
  lookup: RepositoryLookupResult,
): Result<string, RepositoryFieldError> {
  if (!lookup.ok) return failure(lookup.reason);
  const checked = validateFullName(lookup.fullName);
  return checked.ok ? checked : failure("gh_unavailable");
}

/**
 * 入力の誤りではなく、手元の環境(`gh`)の問題かを返す。API は、これらを 503 で返す。
 *
 * @param error リポジトリの欄のエラー。
 */
export function isEnvironmentError(error: RepositoryFieldError): boolean {
  return (
    error.code === "gh_unavailable" ||
    error.code === "gh_unauthenticated" ||
    error.code === "gh_token_rejected"
  );
}
