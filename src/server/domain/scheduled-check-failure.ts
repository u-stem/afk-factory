import { refusedFetchForms } from "@/server/domain/refused-fetch";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/**
 * 点検を動かせなかった訳の一覧。語は、足すだけで消さない。前の版が保存した訳を、後の版も読むため。
 *
 * - `repository_denied`: リポジトリを使えない(見つからない、権限がないなど)
 * - `folder_failed`: 作業のフォルダを作れなかった
 * - `confinement_failed`: 設定が求める囲いを、使えなかった
 * - `setup_failed`: `setup` のコマンドが失敗したか、起動できなかった
 * - `timed_out`: `setup` か点検のコマンドが、時間の上限を超えた
 * - `gh_login_failed`: 渡すと決めた gh のログインを、渡せなかった(gh にログインしていない、置き場に書けないなど)
 * - `not_started`: 点検のコマンドを起動できなかった(コマンドがないなど)
 * - `internal_error`: ファクトリーの側で、思わぬ誤りが起きた
 */
export const SCHEDULED_CHECK_REASONS = [
  "repository_denied",
  "folder_failed",
  "confinement_failed",
  "setup_failed",
  "timed_out",
  "gh_login_failed",
  "not_started",
  "internal_error",
] as const;

/** 点検を動かせなかった訳。 */
export type ScheduledCheckReason = (typeof SCHEDULED_CHECK_REASONS)[number];

/** 失敗したコマンドの、終了コードと、2つの出力。 */
export type FailedCommand = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

/** コマンドの終わり方。`timed_out` は、時間の上限で止めたこと。`no_gh_login` は、渡すはずの gh のログインを渡せず、流さなかったこと。 */
export type CommandEnd =
  | (FailedCommand & { readonly kind: "exited" })
  | { readonly kind: "timed_out" }
  | { readonly kind: "not_started" }
  | { readonly kind: "no_gh_login" };

/**
 * コマンドの終わり方から分かること。
 *
 * - `unverified`: 確かめられなかった。間を空けて流し直す
 * - `failed`: 終わり方だけでは、相手に問い合わせられなかったためか分からない失敗
 */
export type CommandVerdict =
  | { readonly kind: "passed" }
  | { readonly kind: "unverified" }
  | { readonly kind: "failed"; readonly failure: FailedCommand }
  | { readonly kind: "cannot_run"; readonly reason: ScheduledCheckReason };

// コマンドが「確かめられなかった」と伝える終了コード(sysexits の EX_TEMPFAIL)。
const EXIT_UNVERIFIED = 75;

// シェルが、コマンドを実行できないときと、見つけられないときの終了コード。
const NOT_STARTED_EXITS: ReadonlySet<number> = new Set([126, 127]);

// 標準エラーの終わりから、つながらない文と、相手が誤りを返した行を探す行の数。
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
  ].join("|"),
  "i",
);

// 相手の側の都合の誤り。回数の上限と、サーバーの障害。
// 403 は入れない。権限が足りないときも返り、流し直しても直らないため。
const REFUSING_STATUSES = String.raw`429|5\d\d`;

// 相手が誤りを返したときに、道具が書く行。
// 番号だけでは当てない。コマンドが、自分の試験の失敗として、状態の番号を書くことがあるため。
// `curl: (22)` の行は入れない。URL がなく、点検の対象のサービスが返した誤りと見分けられないため。
const REFUSED_LINES: readonly RegExp[] = [
  // `bun audit` は POST で問い合わせる。
  ...refusedFetchForms(REFUSING_STATUSES, "[A-Z]+"),
  // `npm audit` が書く行。`npm error code` の行は出ない。
  new RegExp(
    `^npm (?:warn|WARN) audit (?:${REFUSING_STATUSES}) .{0,500}- [A-Z]+ https?://`,
  ),
  // `gh api` が書く行。
  new RegExp(`(?<![a-z])gh: .*HTTP (?:${REFUSING_STATUSES})\\b`, "i"),
  // gh のほかのコマンドが書く行。前に `failed to get runs: ` などが付くことがある。文の長さを限るのは、長い行で遅くならないため。
  new RegExp(
    `(?:^|: )HTTP (?:${REFUSING_STATUSES})(?:: .{0,500})? \\(https://api\\.github\\.com/\\S*\\)$`,
  ),
];

// 標準出力は見ない。脆弱性の題などに、同じ語が入りうるため。
function saysUnanswered(stderr: string): boolean {
  const lines = stderr.trimEnd().split("\n").slice(-NETWORK_TEXT_LINES);
  return (
    NETWORK_TEXT.test(lines.join("\n")) ||
    lines
      .map((line) => line.replaceAll(TERMINAL_SEQUENCE, "").trim())
      .some((line) => REFUSED_LINES.some((form) => form.test(line)))
  );
}

/**
 * コマンドの終わり方を見分ける。
 *
 * `failed` のときは、呼ぶ側が、つながるかを確かめてから、失敗とする。
 * つながらない文か、相手が誤りを返した行があれば、つながっていても `unverified` にする。特定の相手だけが落ちていることがあるため。
 *
 * @param step `setup` のコマンドか、点検のコマンドか。
 * @param end コマンドの終わり方。
 */
export function judgeCommand(
  step: "setup" | "command",
  end: CommandEnd,
): CommandVerdict {
  if (end.kind === "timed_out") {
    return { kind: "cannot_run", reason: "timed_out" };
  }
  if (end.kind === "no_gh_login") {
    return { kind: "cannot_run", reason: "gh_login_failed" };
  }
  if (end.kind === "not_started" || NOT_STARTED_EXITS.has(end.exitCode)) {
    const reason = step === "setup" ? "setup_failed" : "not_started";
    return { kind: "cannot_run", reason };
  }
  if (end.exitCode === 0) return { kind: "passed" };
  if (end.exitCode === EXIT_UNVERIFIED || saysUnanswered(end.stderr)) {
    return { kind: "unverified" };
  }
  const { exitCode, stdout, stderr } = end;
  return { kind: "failed", failure: { exitCode, stdout, stderr } };
}

/** コマンドを流した作業のフォルダ。回ごとに変わるので、出力から除く。 */
export type CheckFolder = {
  /** 作業のフォルダの絶対パス。 */
  readonly path: string;
  /** フォルダとブランチの名前に入る、回の ID。 */
  readonly attemptId: string;
};

// 端末の色の印など、ESC か C1 で始まる列。終わりの文字がない列は、行の終わりまでで止め、次の行を巻き込まない。
const TERMINAL_SEQUENCE = new RegExp(
  String.raw`(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|(?:\u001B\]|\u009D)[^\u0007\u001B\n]*(?:\u0007|\u001B\\)?|\u001B[@-_]`,
  "g",
);

/**
 * 失敗したコマンドの2つの出力を、説明に載せて、比べられる1つの文にする。
 *
 * 色の印、見えない文字、作業のフォルダのパス、回の ID を除く。標準出力の後ろに、標準エラーをつなぐ。
 *
 * @param failure 失敗したコマンドの出力。
 * @param folder コマンドを流した作業のフォルダ。
 * @returns 前後の空の行を除いた文。何も出なければ空。
 */
export function checkOutputOf(
  failure: FailedCommand,
  folder: CheckFolder,
): string {
  return [failure.stdout, failure.stderr]
    .map((text) =>
      stripInvisibleCharacters(text.replaceAll(TERMINAL_SEQUENCE, ""))
        .replaceAll(folder.path, ".")
        .replaceAll(folder.attemptId, "")
        .replace(/^\n+/, "")
        .trimEnd(),
    )
    .filter((text) => text !== "")
    .join("\n");
}

// 略称と正式名だけに当てる。`Marked 3` のような、略称で始まるふつうの語と件数を消さないため。
const MONTH = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b\.?`;
const WEEKDAY =
  "(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)";
const CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:\s?[AP]M\b)?(?:Z|\s?[+-]\d{2}:?\d{2}\b)?`;

// 同じ問題でも、流すたびに変わる所。日時と、かかった時間。
// 秒のない時刻は、日付に続くときだけ除く。`a.ts:12:30` のような、行と桁の番号を消さないため。
const VARYING = [
  String.raw`(?<!\d)\d{4}[-/]\d{2}[-/]\d{2}(?:(?:T|,?\s)${CLOCK})?`,
  String.raw`(?:\b${WEEKDAY},?\s)?\b(?:${MONTH}\s\d{1,2}|\d{1,2}\s${MONTH})(?!\d)(?:,?\s\d{4})?(?:,?\s${CLOCK})?`,
  String.raw`(?<![\d:])\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?(?![\d:])`,
  String.raw`(?<![\w.,])(?:\d+h\s?)?(?:\d+m\s?)?\d[\d,]*(?:\.\d+)?\s?(?:ns|µs|μs|us|ms|s|secs?|seconds?|milliseconds?|mins?|minutes?|hours?)\b`,
].map((pattern) => new RegExp(pattern, "g"));

function comparableLines(output: string): readonly string[] {
  const lines = output.split("\n").map((line) =>
    VARYING.reduce((rest, pattern) => rest.replaceAll(pattern, ""), line)
      .replaceAll(/\s+/g, " ")
      .trim(),
  );
  return lines.filter((line) => line !== "");
}

// 2つの出力に共通する行。同じ行は、出た回数の少ないほうの数だけ残す。
function commonLines(
  first: readonly string[],
  second: readonly string[],
): readonly string[] {
  const left = new Map<string, number>();
  for (const line of first) left.set(line, (left.get(line) ?? 0) + 1);
  return second.filter((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count > 0;
  });
}

/**
 * 続けて2回失敗したことから、同じ問題かを比べる文を作る。
 *
 * 2回とも出た行だけを使う。毎回変わる行(一時のファイルの名前、番号など)で、同じ問題を違うものと見ないため。
 * 同じ行は、出た回数の少ないほうの数だけ使う。場所も件数も書かないコマンドでは、行の数だけが、問題が増えたことを示すため。
 * 2回とも出た行がなければ、2回目の全体を使う。
 * 行の順は比べない。並行して流れるコマンドは、流すたびに順が変わるため。
 *
 * @param first 1回目の終了コードと、`checkOutputOf` の文。
 * @param second 2回目の終了コードと、`checkOutputOf` の文。
 * @returns 終了コードと、並べ替えた行。同じ問題なら、同じ文になる。
 */
export function comparableProblem(
  first: { readonly exitCode: number; readonly output: string },
  second: { readonly exitCode: number; readonly output: string },
): string {
  const lines = comparableLines(second.output);
  const common = commonLines(comparableLines(first.output), lines);
  const codes = new Set([first.exitCode, second.exitCode]);
  return [
    [...codes].toSorted((a, b) => a - b).join(","),
    ...(common.length > 0 ? common : lines).toSorted(),
  ].join("\n");
}
