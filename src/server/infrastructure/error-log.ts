// サーバーが例外を標準エラーに書く口。
// 保存先の例外の文は、問い合わせの値(タイトル、本文、行の値)を含むので、書かない。ほかの例外は、そのまま書く。

import { errorLabel, loggableError } from "@/server/application/loggable-error";

/**
 * 失敗を、どこで何が起きたかの文と一緒に、標準エラーに書く。
 *
 * 書く値は、`loggableError` が決める。
 *
 * @param message どこで何が起きたかの英語の文。
 * @param error 投げられた値。
 */
export function logError(message: string, error: unknown): void {
  console.error(message, loggableError(error));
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
 * `onError` に渡す関数を作る。例外の文は、どの例外でも書かず、呼び方(`errorLabel`)だけを残す。
 *
 * 保存先の外の例外でも、文に行の値や検証の名前が入りうる場所で使う。
 *
 * @param message どこで起きたかの英語の文。
 * @returns 例外を受けて書く関数。
 */
export function errorNameLogger(message: string): (error: unknown) => void {
  return (error) => {
    logError(message, errorLabel(error));
  };
}
