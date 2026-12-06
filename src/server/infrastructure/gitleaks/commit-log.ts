import type { Segment } from "@/server/infrastructure/gitleaks/stdin-text";

/** 走査するコミットの1つ。`text` は、`git cat-file commit` が出す生のオブジェクト(ヘッダー、空の行、メッセージ)。 */
export type RawCommit = Segment & {
  /** コミットの SHA。 */
  readonly sha: string;
};

/** コミットの中の、見つかった場所。メッセージの行は、メッセージの中の行(1 から数える)。 */
export type CommitPlace =
  | { readonly kind: "header" }
  | { readonly kind: "message"; readonly line: number };

// SHA-1 は 40 桁、SHA-256 は 64 桁の 16 進数。
const SHA_LINE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * `git rev-list` の出力を、コミットの SHA の並びとして読む。
 *
 * @param stdout git の標準出力。1行に1つの SHA。
 * @returns 出力の順の SHA。SHA でない行や、改行で終わらない出力は undefined。
 */
export function parseShaList(stdout: string): string[] | undefined {
  if (stdout === "") return [];
  if (!stdout.endsWith("\n")) return undefined;
  const shas = stdout.slice(0, -1).split("\n");
  return shas.every((sha) => SHA_LINE.test(sha)) ? shas : undefined;
}

/**
 * 生のコミットのオブジェクトの行が、ヘッダーとメッセージのどちらにあるかを決める。
 *
 * 最初の空の行より前がヘッダー、後がメッセージ。
 * 空の行そのものに始まる値は、メッセージの1行目として数える。
 *
 * @param text 生のコミットのオブジェクト。
 * @param line オブジェクトの中の行。1 から数える。
 * @returns ヘッダーか、メッセージの中の行。
 */
export function placeInCommit(text: string, line: number): CommitPlace {
  const headerLines = text.split("\n").indexOf("");
  if (headerLines === -1 || line <= headerLines) return { kind: "header" };
  return { kind: "message", line: Math.max(1, line - headerLines - 1) };
}
