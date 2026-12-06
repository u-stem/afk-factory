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

// 文字コードの名前の形。ヘッダーの値は書いた人が決めるので、これに合う短いものだけを詳細に出す。
// 値が秘密の値であっても、実行の記録に残さないため。
const ENCODING_NAME = /^[A-Za-z0-9._:-]{1,16}$/;

/**
 * 生のコミットのオブジェクトが、UTF-8 でない `encoding` のヘッダーを持つかを調べる。
 *
 * git は、この名前で、メッセージを別の文字コードに読み替える。
 * 走査は、バイトをそのまま UTF-8 として読むので、読み替えた後だけに現れる値を見落とす。
 * 大文字と小文字は区別しない。`UTF-8` と `utf8` は UTF-8 とみなす。
 *
 * @param text 生のコミットのオブジェクト。
 * @returns UTF-8 でない文字コードの名前。名前の形でない値は `(not shown)`。なければ undefined。
 */
export function undecodedEncoding(text: string): string | undefined {
  const headers = text.split("\n");
  const end = headers.indexOf("");
  const value = headers
    .slice(0, end === -1 ? undefined : end)
    .find(
      (line) =>
        line.startsWith("encoding ") &&
        !["utf-8", "utf8"].includes(
          line.slice("encoding ".length).toLowerCase(),
        ),
    )
    ?.slice("encoding ".length);
  if (value === undefined) return undefined;
  return ENCODING_NAME.test(value) ? value : "(not shown)";
}
