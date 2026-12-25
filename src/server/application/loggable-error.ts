// 例外のうち、ログに書いてよい部分を取り出す。
// 保存先の例外の文は、問い合わせの値(タイトル、本文、行の値)を含むので、書かない。
// presentation からも使うので、外部の依存(drizzle)は読み込まず、保存先の例外は形で見分ける。

import {
  exceptionKind,
  isErrorCode,
  MAX_ERRORS_NAMED,
  UNKNOWN_ERROR_KIND,
} from "@/server/domain/internal-error";

// スタックのうち、呼び出しの場所の行。
const FRAME_LINE = /^\s+at /;

function nameOf(error: Error): string {
  const { name, message } = error;
  // 名前が文字列でない例外は、呼び方を作れない。
  if (typeof name !== "string") throw new TypeError("name is not a string");
  if (!("code" in error) || !isErrorCode(error.code)) return name;
  // SQLite の制約の文は、表と列の名前だけで、値を含まない。どの制約かが分かるように残す。
  return name === "SQLiteError" && error.code.startsWith("SQLITE_CONSTRAINT")
    ? `${name} ${error.code}: ${message}`
    : `${name} ${error.code}`;
}

// 例外と、その原因を、外側から `MAX_ERRORS_NAMED` まで並べる。例外でなければ空。
function causesOf(error: unknown): readonly Error[] {
  const errors: Error[] = [];
  let current = error;
  while (current instanceof Error && errors.length < MAX_ERRORS_NAMED) {
    errors.push(current);
    current = current.cause;
  }
  return errors;
}

/**
 * ログに書いてよい、例外の呼び方を作る。例外の文は、SQLite の制約のもの(表と列の名前)だけを含む。
 *
 * drizzle は、保存先の例外を別の例外に包む。包まれた code(`SQLITE_FULL` など)が分かるように、原因も並べる。
 *
 * @param error 投げられた値。
 * @returns 例外の名前と、短い大文字の code があれば code。原因が例外なら、続けて並べる。例外でないか、読めなければ `unknown`。投げない。
 */
export function errorLabel(error: unknown): string {
  try {
    const names = causesOf(error).map(nameOf);
    return names.length === 0 ? "unknown" : names.join(", caused by ");
  } catch {
    // ログの道具が投げると、呼んだ側の失敗の扱いが止まる。
    return "unknown";
  }
}

/**
 * 内部エラーの記録に残す、例外の種類を作る。
 *
 * 残すのは、例外の名前と code だけである。`errorLabel` は、SQLite の制約の文を含むので、記録には使わない。
 *
 * @param error 投げられた値。
 * @returns 種類。例外でないか、読めなければ `UNKNOWN_ERROR_KIND`。投げない。
 */
export function errorKind(error: unknown): string {
  try {
    return exceptionKind(
      causesOf(error).map((cause) => ({
        name: cause.name,
        code: "code" in cause ? cause.code : undefined,
      })),
    );
  } catch {
    // 名前を読むだけで投げる例外でも、呼んだ側の失敗の扱いを止めない。
    return UNKNOWN_ERROR_KIND;
  }
}

/**
 * 値で返った失敗から作る例外。失敗を返したつなぎ目(gh、git)が、もう数えている。
 *
 * ログの口は、この例外を書くだけで、数えない。捕まえた例外を包むためには使わない。
 */
export class CountedFailure extends Error {}

/**
 * 文を書かずに、呼び方(`errorLabel`)だけをログに残す例外。文に、行の値や質問の文が入りうる所で、ログの口に渡す。
 *
 * 数える側は、包んだ例外から種類を取る。
 */
export class NameOnly {
  /** 投げられた値。 */
  readonly error: unknown;

  /** @param error 投げられた値。 */
  constructor(error: unknown) {
    this.error = error;
  }
}

// スタックから、呼び出しの場所の行だけを取り出す。
// スタックの先頭には例外の文があり、文の中の値は、場所の行に見える行を持てる。そのため、文をまるごと飛ばしてから選ぶ。
// 文が見つからなければ、どこまでが文か分からないので、何も返さない。
function framesOf(error: unknown): readonly string[] {
  try {
    if (!(error instanceof Error)) return [];
    const { stack, message } = error;
    const at = stack?.indexOf(message) ?? -1;
    if (stack === undefined || at < 0) return [];
    return stack
      .slice(at + message.length)
      .split("\n")
      .filter((line) => FRAME_LINE.test(line));
  } catch {
    return [];
  }
}

/**
 * 例外を投げた場所を読む。
 *
 * @param error 投げられた値。
 * @returns スタックの先頭の場所の行(`at ...`)。例外でないか、スタックを読めなければ undefined。投げない。
 */
export function topFrameOf(error: unknown): string | undefined {
  return framesOf(error)[0]?.trim();
}

// drizzle の `DrizzleQueryError` は、名前を持たず、`query` と `params` を持つ。
function isStorageError(value: object): boolean {
  return (
    ("name" in value &&
      (value.name === "SQLiteError" || value.name === "DrizzleError")) ||
    ("query" in value && "params" in value)
  );
}

function membersOf(value: object): readonly unknown[] {
  return "errors" in value && Array.isArray(value.errors) ? value.errors : [];
}

// `console.error` は原因と `AggregateError` の中身もすべて書くので、どこかに保存先の例外があるかを、終わりまで見る。
function holdsStorageError(error: unknown): error is object {
  const seen = new Set<object>();
  const pending = [error];
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current !== "object" || current === null) continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (isStorageError(current)) return true;
    if ("cause" in current) pending.push(current.cause);
    pending.push(...membersOf(current));
  }
  return false;
}

/**
 * `console.error` に渡してよい値にする。
 *
 * 保存先の例外(と、それを原因か中身に持つ例外)は、呼び方(`errorLabel`)と、呼び出しの場所だけの文字列にする。
 * `NameOnly` は、呼び方だけの文字列にする。
 *
 * @param error 投げられた値。
 * @returns 保存先の例外でも `NameOnly` でもなければ、渡した値そのもの。調べられない値は `unknown`。投げない。
 */
export function loggableError(error: unknown): unknown {
  if (error instanceof NameOnly) return errorLabel(error.error);
  try {
    if (!holdsStorageError(error)) return error;
    return [
      errorLabel(error),
      ...membersOf(error).map((member) => `  ${errorLabel(member)}`),
      ...framesOf(error),
    ].join("\n");
  } catch {
    return "unknown";
  }
}
