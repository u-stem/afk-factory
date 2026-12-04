import { isGithubOwnerName } from "@/server/domain/github-owner";
import type { Result } from "@/server/domain/validation";

// gh を使えないことを表す、手元の環境のエラーのコード。
type EnvironmentErrorCode =
  "gh_unavailable" | "gh_unauthenticated" | "gh_token_rejected";

// 付け足す値のない、エラーのコード。
type PlainErrorCode =
  | "required"
  | "invalid_format"
  | "owner_required"
  | EnvironmentErrorCode
  | "already_registered";

/**
 * GitHub が見つけたリポジトリ。名前だけの入力で2つ以上見つかったときに、登録の候補として画面に返す。
 *
 * `parent` は、フォークの元の正式な `owner/name`。フォークでないときと、gh が元を返さないときは null。
 */
type RepositoryCandidate = {
  readonly fullName: string;
  readonly isFork: boolean;
  readonly parent: string | null;
};

/** 名前だけの入力で、どの owner の下を探したか。見つからないときの文に使う。 */
type RepositorySearch = {
  readonly name: string;
  readonly owners: readonly string[];
};

/**
 * リポジトリの入力が受け付けられない理由。API の本文に、そのまま載る。
 *
 * `owner_required` は、名前だけの入力なのに、owner を1つも登録していないこと。
 * `not_found` は、GitHub にないか、読む権限がないこと。GitHub は、権限のない非公開のリポジトリを「ない」と返すので、分けない。
 * `not_found` の `searched` は、名前だけの入力で探した owner と名前。`owner/name` と URL の入力では付けない。
 * `ambiguous` は、名前だけの入力が2つ以上の owner で見つかったこと。勝手に選ばず、`candidates` から選び直してもらう。
 * `gh_unauthenticated` は、gh のログインがないか、ログインのトークンが使えないこと。`gh auth login` で直る。
 * `gh_token_rejected` は、環境変数(`GH_TOKEN` か `GITHUB_TOKEN`)のトークンを GitHub が受け付けないこと。
 * gh は環境変数のトークンを優先し、`gh auth login` も断るので、分ける。
 * 作業項目の `FieldError` とは分ける(`ProductFieldError` と同じ理由)。
 */
export type RepositoryFieldError =
  | { readonly field: "repository"; readonly code: PlainErrorCode }
  | {
      readonly field: "repository";
      readonly code: "not_found";
      readonly searched?: RepositorySearch;
    }
  | {
      readonly field: "repository";
      readonly code: "ambiguous";
      readonly candidates: readonly RepositoryCandidate[];
    };

/** 同じプロダクトに、登録してあること。 */
export const ALREADY_REGISTERED: RepositoryFieldError = {
  field: "repository",
  code: "already_registered",
};

/** `owner/name` を GitHub に問い合わせた結果。成功なら、GitHub が返した正式な表記と、フォークの元を持つ。 */
export type RepositoryLookupResult =
  | ({ readonly ok: true } & RepositoryCandidate)
  | {
      readonly ok: false;
      readonly reason: EnvironmentErrorCode | "not_found";
    };

/**
 * GitHub に問い合わせる `owner/name` の並び。
 *
 * `searched` は、名前だけの入力で探した owner と名前。`owner/name` と URL の入力では undefined。
 */
export type RepositoryLookupPlan = {
  readonly references: readonly string[];
  readonly searched: RepositorySearch | undefined;
};

/** 入力から取り出したリポジトリの参照。`full_name` は `owner/name` の形、`name` は名前だけの形。 */
type RepositoryReference =
  | { readonly kind: "full_name"; readonly fullName: string }
  | { readonly kind: "name"; readonly name: string };

/**
 * 新しく登録するリポジトリ。`fullName` は、GitHub が返した正式な表記。
 *
 * `githubId` は、GitHub のリポジトリの ID。名前で確かめて登録する今の流れでは null を渡す。
 */
export type NewRepository = {
  readonly id: string;
  readonly productId: string;
  readonly fullName: string;
  readonly githubId: string | null;
  readonly createdAt: Date;
};

// GitHub の名前の決まり。name は英数字、`.`、`_`、`-` で 100 文字まで。`.` と `..` だけの名前は、下で別に弾く。
// owner の決まりは github-owner.ts にある。
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

// GitHub のホストの URL。スキームとホストは大文字小文字を区別しない。
const HTTPS_URL = /^https:\/\/github\.com\/(.+)$/i;
const SSH_URL = /^git@github\.com:(.+)$/i;

// 環境のエラーを返すときの優先の順。
// ログインとトークンの問題は、どの owner の問い合わせにも同じく効き、直し方もはっきりしているので、先に返す。
const ENVIRONMENT_PRIORITY: readonly EnvironmentErrorCode[] = [
  "gh_token_rejected",
  "gh_unauthenticated",
  "gh_unavailable",
];

function failure<T>(code: PlainErrorCode): Result<T, RepositoryFieldError> {
  return { ok: false, errors: [{ field: "repository", code }] };
}

// URL の形なら、ホストの後ろの `owner/name` の部分を取り出す。どちらの URL でもなければ undefined を返す。
// https の URL は、末尾の `/` と `.git` を除く。ssh の URL は、末尾の `.git` を除く。
function urlPathOf(text: string): string | undefined {
  const https = HTTPS_URL.exec(text)?.[1];
  if (https !== undefined) {
    return https.replace(/\/$/, "").replace(/\.git$/, "");
  }
  const ssh = SSH_URL.exec(text)?.[1];
  return ssh?.replace(/\.git$/, "");
}

function isValidName(name: string): boolean {
  return NAME.test(name) && name !== "." && name !== "..";
}

/**
 * 入力から、GitHub のリポジトリの参照を取り出す。
 *
 * 前後の空白を除いてから、次の形を受ける。
 * `owner/name`、`https://github.com/owner/name`、`git@github.com:owner/name.git` は `full_name` にする。
 * `/` を含まず URL でもない `name` は、`name` にする。どの owner の下を探すかは、`planRepositoryLookup` が決める。
 * GitHub 以外のホストは受けない。大文字小文字は、入力のまま残す。正式な表記は、GitHub に問い合わせて決める。
 * `gh` を呼ぶ前に使う。形の合わない入力を、`gh` の引数に渡さないため。
 *
 * @param input 利用者が入力した文字列。
 * @returns 取り出した参照。空なら `required`、どの形にも合わなければ `invalid_format` を返す。
 */
export function parseRepositoryReference(
  input: string,
): Result<RepositoryReference, RepositoryFieldError> {
  const text = input.trim();
  if (text === "") return failure("required");
  const urlPath = urlPathOf(text);
  const parts = (urlPath ?? text).split("/");
  // 名前だけの形は、URL でない入力にだけ認める。owner だけの URL(`https://github.com/acme`)は、形の誤りにする。
  if (urlPath === undefined && parts.length === 1 && isValidName(text)) {
    return { ok: true, value: { kind: "name", name: text } };
  }
  // `/` がなく、名前の決まりにも合わない入力は、ここへ落ちる。`name` が undefined になり、`invalid_format` で終わる。
  const [owner, name, ...rest] = parts;
  if (
    owner === undefined ||
    name === undefined ||
    rest.length > 0 ||
    !isGithubOwnerName(owner) ||
    !isValidName(name)
  ) {
    return failure("invalid_format");
  }
  return {
    ok: true,
    value: { kind: "full_name", fullName: `${owner}/${name}` },
  };
}

/**
 * 正式な表記の `owner/name` だけを受ける。URL、名前だけの形、前後の空白は受けない。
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
  return parsed.ok &&
    parsed.value.kind === "full_name" &&
    parsed.value.fullName === text
    ? { ok: true, value: text }
    : failure("invalid_format");
}

/**
 * 入力の参照から、GitHub に問い合わせる `owner/name` の並びを決める。
 *
 * `owner/name` の形は、そのまま1つだけ問い合わせる。owner の登録の有無に関わらない。
 * 名前だけの形は、登録したすべての owner の下を、登録した順に問い合わせる。
 *
 * @param reference `parseRepositoryReference` が取り出した参照。
 * @param owners 登録した owner の名前。登録した順。
 * @returns 問い合わせの並び。名前だけの形で owner が1つもなければ `owner_required` を返す。
 */
export function planRepositoryLookup(
  reference: RepositoryReference,
  owners: readonly string[],
): Result<RepositoryLookupPlan, RepositoryFieldError> {
  if (reference.kind === "full_name") {
    return {
      ok: true,
      value: { references: [reference.fullName], searched: undefined },
    };
  }
  if (owners.length === 0) return failure("owner_required");
  return {
    ok: true,
    value: {
      references: owners.map((owner) => `${owner}/${reference.name}`),
      searched: { name: reference.name, owners },
    },
  };
}

// gh が `owner/name` の形でない名前を返したら、gh を使えなかったとみなす。
function checkAnswer(lookup: RepositoryLookupResult): RepositoryLookupResult {
  return lookup.ok && !validateFullName(lookup.fullName).ok
    ? { ok: false, reason: "gh_unavailable" }
    : lookup;
}

// GitHub は、名前の変わった owner の古い名前でも、移った先のリポジトリを返す。
// 同じリポジトリを2つの候補にしないよう、正式な表記で1つにまとめる。先に来たほうを残す。
function distinctCandidates(
  candidates: readonly RepositoryCandidate[],
): RepositoryCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = candidate.fullName.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function notFound(
  searched: RepositorySearch | undefined,
): RepositoryFieldError {
  return searched === undefined
    ? { field: "repository", code: "not_found" }
    : { field: "repository", code: "not_found", searched };
}

/**
 * GitHub に問い合わせた答えから、登録するリポジトリを決める。
 *
 * 見つかったもののうち、プロダクトに登録済みのものは、先に除く。登録済みのものを候補に出しても、選べば断るだけのため。
 * 残りが2つ以上なら、勝手に選ばずに `ambiguous` を返す。フォークでは、元とフォークのどちらで作業したいかが場合によって違うため。
 * 残りが1つ以下で、gh の環境のエラーがあれば、そのエラーを返す。
 * 確かめられなかった owner にも同じ名前があるかもしれず、「ない」や「1つだけ」という答えが当てにならないため。
 * 残りが1つなら、それを登録する。残りがなく、除いたものがあれば `already_registered` を返す。
 * 答えから見た登録済みは、gh を待つ間の登録を知らない。そのときは、保存先の一意の制約が受け持つ。
 * アーカイブ済みのリポジトリも登録できる。作業できるかは、使うときに確かめる。
 *
 * @param plan 問い合わせた `owner/name` の並びと、名前だけの入力なら探したこと。
 * @param lookups `plan.references` と同じ順の答え。
 * @param registered プロダクトに登録済みのリポジトリの正式な表記。大文字小文字を区別せずに比べる。
 * @returns 登録する正式な名前か、入力の欄のエラー。`gh` が `owner/name` の形でない値を返したときは、`gh_unavailable` にする。
 */
export function judgeRepositoryLookups(
  plan: RepositoryLookupPlan,
  lookups: readonly RepositoryLookupResult[],
  registered: readonly string[],
): Result<string, RepositoryFieldError> {
  const answers = lookups.map(checkAnswer);
  const existing = new Set(registered.map((name) => name.toLowerCase()));
  const all = distinctCandidates(
    answers.flatMap((answer) =>
      answer.ok
        ? [
            {
              fullName: answer.fullName,
              isFork: answer.isFork,
              parent: answer.parent,
            },
          ]
        : [],
    ),
  );
  const found = all.filter(
    (candidate) => !existing.has(candidate.fullName.toLowerCase()),
  );
  if (found.length >= 2) {
    return {
      ok: false,
      errors: [{ field: "repository", code: "ambiguous", candidates: found }],
    };
  }
  const reasons = answers.flatMap((answer) =>
    answer.ok ? [] : [answer.reason],
  );
  const environment = ENVIRONMENT_PRIORITY.find((code) =>
    reasons.includes(code),
  );
  if (environment !== undefined) return failure(environment);
  const [only] = found;
  if (only !== undefined) return { ok: true, value: only.fullName };
  if (all.length > 0) return { ok: false, errors: [ALREADY_REGISTERED] };
  return { ok: false, errors: [notFound(plan.searched)] };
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
