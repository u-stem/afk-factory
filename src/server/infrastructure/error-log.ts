// サーバーが例外を標準エラーに書く口。
// 保存先の例外の文は、問い合わせの値(タイトル、本文、行の値)を含むので、書かない。ほかの例外は、そのまま書く。

import { DrizzleError, DrizzleQueryError } from "drizzle-orm";

import { errorLabel } from "@/server/application/failure-notes";

// スタックのうち、呼び出しの場所の行。
const FRAME_LINE = /^\s+at /;

function isStorageError(error: Error): boolean {
  return (
    error instanceof DrizzleQueryError ||
    error instanceof DrizzleError ||
    error.name === "SQLiteError"
  );
}

// `console.error` は原因もすべて書くので、原因のどこかに保存先の例外があるかを、終わりまで見る。
function holdsStorageError(error: unknown): error is Error {
  const seen = new Set<Error>();
  let current = error;
  while (current instanceof Error && !seen.has(current)) {
    if (isStorageError(current)) return true;
    seen.add(current);
    current = current.cause;
  }
  return false;
}

// スタックから、呼び出しの場所の行だけを取り出す。
// スタックの先頭には例外の文があり、文の中の値は、場所の行に見える行を持てる。そのため、文をまるごと飛ばしてから選ぶ。
// 文が見つからなければ、どこまでが文か分からないので、何も返さない。
function framesOf(error: Error): readonly string[] {
  const stack = error.stack ?? "";
  const at = stack.indexOf(error.message);
  if (at < 0) return [];
  return stack
    .slice(at + error.message.length)
    .split("\n")
    .filter((line) => FRAME_LINE.test(line));
}

/**
 * 失敗を、どこで何が起きたかの文と一緒に、標準エラーに書く。
 *
 * 保存先の例外(と、それを原因に持つ例外)は、例外の呼び方(`errorLabel`)と、呼び出しの場所だけを書く。
 *
 * @param message どこで何が起きたかの英語の文。
 * @param error 投げられた値。
 */
export function logError(message: string, error: unknown): void {
  console.error(
    message,
    holdsStorageError(error)
      ? [errorLabel(error), ...framesOf(error)].join("\n")
      : error,
  );
}

/**
 * `onError` に渡す関数を作る。例外は、`logError` で書く。
 *
 * @param message どこで起きたかの英語の文。
 * @returns 例外を受けて書く関数。
 */
export function errorLogger(message: string): (error: unknown) => void {
  return (error) => {
    logError(message, error);
  };
}

/**
 * `onError` に渡す関数を作る。例外の文は、どの例外でも書かず、名前だけを残す。
 *
 * 保存先の外の例外でも、文に行の値や検証の名前が入りうる場所で使う。
 *
 * @param message どこで起きたかの英語の文。
 * @returns 例外を受けて書く関数。
 */
export function errorNameLogger(message: string): (error: unknown) => void {
  return (error) => {
    logError(message, error instanceof Error ? error.name : "unknown");
  };
}
