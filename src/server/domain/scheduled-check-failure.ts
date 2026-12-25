/**
 * 定期の確認を動かせなかった訳の一覧。語は、足すだけで消さない。前の版が保存した訳を、後の版も読むため。
 *
 * - `repository_denied`: リポジトリを使えない(見つからない、権限がないなど)
 * - `folder_failed`: 作業のフォルダを作れなかった
 * - `setup_failed`: `setup` のコマンドが失敗したか、起動できなかった
 * - `timed_out`: `setup` か確認のコマンドが、時間の上限を超えた
 * - `not_started`: 確認のコマンドを起動できなかった(コマンドがないなど)
 * - `internal_error`: ファクトリーの側で、思わぬ誤りが起きた
 */
export const SCHEDULED_CHECK_REASONS = [
  "repository_denied",
  "folder_failed",
  "setup_failed",
  "timed_out",
  "not_started",
  "internal_error",
] as const;

/** 定期の確認を動かせなかった訳。 */
export type ScheduledCheckReason = (typeof SCHEDULED_CHECK_REASONS)[number];

/** コマンドの終わり方のうち、見分けに使うもの。`timed_out` は、時間の上限で止めたこと。 */
export type CommandEnd =
  | {
      readonly kind: "exited";
      readonly exitCode: number;
      readonly stderr: string;
    }
  | { readonly kind: "timed_out" }
  | { readonly kind: "not_started" };

/**
 * コマンドの終わり方から分かること。
 *
 * - `unverified`: 確かめられなかった。間を空けて流し直す
 * - `failed`: 終わり方だけでは、つながらなかったためか分からない失敗
 */
export type CommandVerdict =
  | { readonly kind: "passed" }
  | { readonly kind: "unverified" }
  | { readonly kind: "failed" }
  | { readonly kind: "cannot_run"; readonly reason: ScheduledCheckReason };

// コマンドが「確かめられなかった」と伝える終了コード(sysexits の EX_TEMPFAIL)。
const EXIT_UNVERIFIED = 75;

// シェルが、コマンドを実行できないときと、見つけられないときの終了コード。
const NOT_STARTED_EXITS: ReadonlySet<number> = new Set([126, 127]);

// 標準エラーの終わりから、つながらない文を探す行の数。
const NETWORK_TEXT_LINES = 20;

// つながらないときに、コマンドが標準エラーに書く文。大文字と小文字は区別しない。
// 初めの3つは、Bun 1.5.0 の fetch が書く。`bun audit` は、名前を引けないと `DNSResolveFailed` と書く。
const NETWORK_TEXT = new RegExp(
  [
    "ConnectionRefused",
    "DNSResolveFailed",
    "FailedToOpenSocket",
    // 英字の続きには当てない。`ModuleNotFoundError` の中の `eNotFound` などを取り違えるため。
    "(?<![a-z])(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH)",
    "Could not resolve host",
    "error connecting to",
    "network is unreachable",
    "TLS handshake timeout",
    "i/o timeout",
    // curl、git、Go の道具が書く文。
    "Failed to connect to",
    "connection refused",
    "connection reset",
    "no such host",
    // GitHub の側の障害。gh が書いた行だけに当てる。コマンドが、自分の試験の失敗として、状態の番号を書くことがあるため。
    "(?<![a-z])gh: .*HTTP 5\\d\\d\\b",
  ].join("|"),
  "i",
);

// 標準出力は見ない。脆弱性の題などに、同じ語が入りうるため。
function saysUnreachable(stderr: string): boolean {
  const lines = stderr.trimEnd().split("\n").slice(-NETWORK_TEXT_LINES);
  return NETWORK_TEXT.test(lines.join("\n"));
}

/**
 * コマンドの終わり方を見分ける。
 *
 * `failed` のときは、呼ぶ側が、つながるかを確かめてから、失敗とする。
 * つながらない文があれば、つながっていても `unverified` にする。特定の相手だけが落ちていることがあるため。
 *
 * @param step `setup` のコマンドか、確認のコマンドか。
 * @param end コマンドの終わり方。
 */
export function judgeCommand(
  step: "setup" | "command",
  end: CommandEnd,
): CommandVerdict {
  if (end.kind === "timed_out") {
    return { kind: "cannot_run", reason: "timed_out" };
  }
  if (end.kind === "not_started" || NOT_STARTED_EXITS.has(end.exitCode)) {
    const reason = step === "setup" ? "setup_failed" : "not_started";
    return { kind: "cannot_run", reason };
  }
  if (end.exitCode === 0) return { kind: "passed" };
  return end.exitCode === EXIT_UNVERIFIED || saysUnreachable(end.stderr)
    ? { kind: "unverified" }
    : { kind: "failed" };
}
