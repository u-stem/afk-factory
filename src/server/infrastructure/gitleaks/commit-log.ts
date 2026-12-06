import type { Segment } from "@/server/infrastructure/gitleaks/stdin-text";

/** 走査するコミットの1つと、そのメッセージ。 */
export type CommitMessage = Segment & {
  /** コミットの SHA。 */
  readonly sha: string;
};

// `%H%n%B` の1件。SHA-1 は 40 桁、SHA-256 は 64 桁。
const RECORD = /^(?:[0-9a-f]{40}|[0-9a-f]{64})\n[\s\S]*$/;

/**
 * `git log -z --format=%H%n%B` の出力を、コミットごとに読む。
 *
 * 各件は NUL で終わる。メッセージは、git が出したまま(末尾の改行を含む)にする。
 * 出力が途中で切れていたら、最後のコミットを黙って落とさず、読めなかったことにする。
 *
 * @param stdout git の標準出力。
 * @returns 出力の順のコミットとメッセージ。形が違う件や、NUL で終わらない出力は undefined。
 */
export function parseCommitLog(stdout: string): CommitMessage[] | undefined {
  if (stdout !== "" && !stdout.endsWith("\0")) return undefined;
  const records = stdout.split("\0").slice(0, -1);
  const messages: CommitMessage[] = [];
  for (const record of records) {
    if (!RECORD.test(record)) return undefined;
    // SHA は改行を含まないので、最初の改行が SHA の終わりになる。
    const newline = record.indexOf("\n");
    messages.push({
      sha: record.slice(0, newline),
      text: record.slice(newline + 1),
    });
  }
  return messages;
}
