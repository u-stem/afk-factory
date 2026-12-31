import { GH_FAILURES } from "@/server/domain/gh-failure";
import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 内部エラーが起きた場所の名前。どのログの口がどの場所かは、`main.ts` の結線が決める。
 *
 * DB に残るので、名前を変えると、前の件数は「そのほか」に入る。
 * 実行の ID、パス、リポジトリの名前は入れない。違う値で起きた同じエラーを、同じ場所に数えるため。
 */
export const INTERNAL_ERROR_SOURCES = [
  // 入口。
  "api",
  "mcp",
  "agent_mcp",
  "assistant_mcp",
  "agent_telemetry",
  "phone",
  "diagram",
  // 入口のどれも受け止めず、`Bun.serve()` の `error` に届いた例外。
  "route",
  // どこも受け止めていない例外と reject。サーバーは、これで終わる。
  "uncaught",
  // 外とのつなぎ目。
  "github",
  "git_remote",
  "npm",
  "release_check",
  // 着手と実行。
  "work_start",
  "run",
  "pattern_routing",
  "readiness_check",
  "input_brief",
  "item_overview",
  "design_overview",
  "conflict_resolution",
  "clean_up",
  "purge",
  // GitHub の見張り。
  "pull_request_sync",
  "github_comments",
  "github_replies",
  "issue_intake",
  "pull_request_review",
  "review_fix",
  "ci_repair",
  "post_merge",
  // ほかの見張りと、画面の読み出し。
  "scheduled_check",
  "improvement_proposal",
  "merged_audit",
  "model_review",
  "update",
  "repositories",
  "agent_github",
  "assistant",
  "factory_status",
  "internal_error_surge",
  "work_log",
  "away",
] as const;

/** 内部エラーが起きた場所の1つ。 */
export type InternalErrorSource = (typeof INTERNAL_ERROR_SOURCES)[number];

/** 数えたまま、まとめた残りを表す名前。知らない場所と、上限を超えた種類と、知らない種類に使う。 */
export const OTHER_INTERNAL_ERROR = "other";

/** 期間の内部エラーの、場所と種類の1組の件数。 */
export type InternalErrorCount = {
  /** 起きた場所。知らない名前の行は `OTHER_INTERNAL_ERROR` にまとめる。 */
  readonly source: InternalErrorSource | typeof OTHER_INTERNAL_ERROR;
  /** 種類。形の合わない行は `OTHER_INTERNAL_ERROR` にまとめる。 */
  readonly kind: string;
  readonly count: number;
};

/** 1時間の1つの場所につき、別々に数える種類の数。これより多い種類は、`OTHER_INTERNAL_ERROR` に足す。 */
export const INTERNAL_ERROR_KIND_LIMIT = 5;

/**
 * 例外でなく値で返る失敗の種類。gh の失敗は `GH_FAILURES` と同じ名前にする。
 *
 * `git_network` は GitHub につながらないこと、`git_failed` は git のほかの失敗を表す。
 * `npm_` は npm のレジストリの答えを読めなかった理由、`release_` は新しい版を確かめられなかった理由を表す。
 */
export const RETURNED_FAILURES = [
  ...GH_FAILURES,
  "git_network",
  "git_failed",
  "npm_network",
  "npm_timeout",
  "npm_status",
  "npm_too_large",
  "npm_unreadable",
  "release_not_finished",
  "release_exit",
  "release_unreadable",
] as const;

/** 例外でなく値で返る失敗の種類の1つ。 */
export type ReturnedFailure = (typeof RETURNED_FAILURES)[number];

/** 投げられた値が、例外でないか、名前を読めないときの種類。 */
export const UNKNOWN_ERROR_KIND = "unknown";

// 名前は、英数字60文字までで、`Error` か `Exception` で終わるものだけにする。値を名前に持つ例外を、残さないため。
const NAME_LIMIT = 60;
const NAME_PATTERN = /^[A-Za-z0-9]*(?:Error|Exception)$/;
const FALLBACK_NAME = "Error";

// 書いてよい code の形。SQLite(`SQLITE_FULL`)とシステム(`ENOSPC`)のものは、短い大文字の識別子である。
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

/** 例外から、原因も含めて読む数の上限。自分を原因に持つ例外でも、終わるようにするため。 */
export const MAX_ERRORS_NAMED = 3;

const CAUSE_SEPARATOR = ", caused by ";

/**
 * 例外の code が、ログと DB に残してよい形か。
 *
 * @param code 例外の code。型は問わない。
 */
export function isErrorCode(code: unknown): code is string {
  return typeof code === "string" && CODE_PATTERN.test(code);
}

function isErrorName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= NAME_LIMIT &&
    NAME_PATTERN.test(name)
  );
}

/**
 * 例外の名前と code から、種類を作る。例外の文は受け取らない。
 *
 * @param errors 投げられた例外と、その原因の、名前と code。外側から順に並べる。`MAX_ERRORS_NAMED` より後は使わない。
 * @returns 種類。形の合わない名前は `Error` にし、形の合わない code は落とす。空なら `UNKNOWN_ERROR_KIND`。
 */
export function exceptionKind(
  errors: readonly { readonly name: unknown; readonly code: unknown }[],
): string {
  if (errors.length === 0) return UNKNOWN_ERROR_KIND;
  return errors
    .slice(0, MAX_ERRORS_NAMED)
    .map(({ name, code }) => {
      const kept = isErrorName(name) ? name : FALLBACK_NAME;
      return isErrorCode(code) ? `${kept} ${code}` : kept;
    })
    .join(CAUSE_SEPARATOR);
}

// 例外の名前と code の1つ分の文が、`exceptionKind` の作る形か。
function isNamedError(text: string): boolean {
  const [name, ...codes] = text.split(" ");
  return (
    isErrorName(name) &&
    (codes.length === 0 || (codes.length === 1 && isErrorCode(codes[0])))
  );
}

/**
 * 文字列が、内部エラーの種類の形か。保存するときと、読み戻すときに確かめる。
 *
 * @param kind 確かめる文字列。
 */
export function isInternalErrorKind(kind: string): boolean {
  if (
    kind === OTHER_INTERNAL_ERROR ||
    kind === UNKNOWN_ERROR_KIND ||
    isOneOf(RETURNED_FAILURES, kind)
  ) {
    return true;
  }
  const errors = kind.split(CAUSE_SEPARATOR);
  return errors.length <= MAX_ERRORS_NAMED && errors.every(isNamedError);
}

/**
 * 文字列が、内部エラーの場所の名前か。
 *
 * @param source 確かめる文字列。
 */
export function isInternalErrorSource(
  source: string,
): source is InternalErrorSource {
  return isOneOf(INTERNAL_ERROR_SOURCES, source);
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * 内部エラーをまとめる区切りの始まりを返す。
 *
 * 区切りは、UTC の正時からの1時間である。日本時間の日の始まりも正時なので、1つの区切りが日をまたがない。
 *
 * @param atMs エラーが起きた時刻。UTC のミリ秒。
 * @returns 区切りの始まりの時刻。UTC のミリ秒。
 */
export function internalErrorBucket(atMs: number): number {
  return Math.floor(atMs / HOUR_MS) * HOUR_MS;
}
