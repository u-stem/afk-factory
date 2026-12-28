import type { CiFailureCause } from "@/server/domain/ci-repair";

/** CI の失敗の原因を分ける判断の、上限。 */
export const CI_DIAGNOSIS_LIMITS = {
  /** 1回の判断が使える金額(米ドル)。 */
  budgetUsd: 0.5,
  /** 1回の判断が使える時間(ミリ秒)。 */
  timeoutMs: 90_000,
  /** 頼みに入れる、変えたファイルのパスの数。 */
  paths: 200,
  /** 頼みに入れる、差分の長さ(コードポイント)。 */
  diff: 24_000,
} as const;

/**
 * 原因を分けるための材料を読めないときに、読み直しを続ける長さ(ミリ秒)。初めて読めなかった時刻から数える。
 * 通信の一時的な失敗は、数分で解ける。過ぎても読めなければ、人に知らせる。
 */
export const CI_MATERIALS_RETRY_MS = 10 * 60 * 1000;

/**
 * 自動で頼むレビューのタスクがまだないときに、できるのを待つ長さ(ミリ秒)。PR を作った実行が終わった時刻から数える。
 * レビューの見張りは5分ごとに流れる。2回分を待ってもタスクがなければ、できないものとする。
 */
export const CI_REVIEW_GRACE_MS = 10 * 60 * 1000;

// 依存の取得が、相手の側の都合で失敗した行。403、429、5xx、名前解決の失敗だけである。
// 404 は、版の指定の誤りでも出るので、入れない。
const FETCH_FAILURES: readonly RegExp[] = [
  // Bun
  /^error: (?:GET|HEAD) https?:\/\/\S+ - (?:403|429|5\d\d)$/,
  // npm
  /^npm (?:ERR!|error) code E(?:403|429|5\d\d|NOTFOUND|AI_AGAIN)$/,
  // curl
  /^curl: \(22\) The requested URL returned error: (?:403|429|5\d\d)\b/,
  /^curl: \(6\) Could not resolve host: /,
  // git
  /^fatal: unable to access '[^']+': (?:The requested URL returned error: (?:403|429|5\d\d)|Could not resolve host: \S+)$/,
];

// 取得の失敗に続けて出る行。それだけでは、ほかの失敗とは言えない。
const FOLLOWING_LINES: readonly RegExp[] = [
  /^##\[error\]Process completed with exit code \d+\.?$/,
  /^npm (?:ERR!|error)(?: (?!code )|$)/,
  /^error: \S+ failed to resolve$/,
];

// 失敗に関わるかもしれない行。
const FAILURE_LINE =
  /err(?:or|!)|could not|fail|exception|panic|fatal|not ok|[✘✗✖✕]/i;

/**
 * ジョブのログの失敗が、依存の取得の失敗だけかを、決まった形の行から答える。
 *
 * ほかの失敗かもしれない行が1つでもあれば、偽にする。偽のジョブの原因は、エージェントが分ける。
 *
 * @param log 失敗したジョブのログ。`cut` は、行を省いたか。省いた行に、ほかの失敗があるかもしれないので、偽にする。
 */
export function isFetchFailureOnly(log: {
  readonly text: string;
  readonly cut: boolean;
}): boolean {
  if (log.cut) return false;
  const failures = log.text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => FAILURE_LINE.test(line))
    .filter((line) => !FOLLOWING_LINES.some((form) => form.test(line)));
  return (
    failures.length > 0 &&
    failures.every((line) => FETCH_FAILURES.some((form) => form.test(line)))
  );
}

/** エージェントが答えた、ジョブの番号と原因の組。 */
export type CiDiagnosisAnswer = {
  readonly number: number;
  readonly cause: CiFailureCause;
};

/**
 * エージェントの答えから、番号のジョブの原因を取り出す。
 *
 * 答えにない番号と、重なる番号は、決められないものとする。
 *
 * @param answers エージェントの答え。
 * @param number ジョブの番号。
 */
export function answeredCause(
  answers: readonly CiDiagnosisAnswer[],
  number: number,
): CiFailureCause {
  const [answer, second] = answers.filter((each) => each.number === number);
  return answer === undefined || second !== undefined
    ? "undecided"
    : answer.cause;
}

// 原因が重なるときの、採る順。
// 組み合わせの失敗は、取り込み先を取り込んでから直すので、PR の変更の失敗より先に採る。
// 決められないジョブが残るときは、流し直せば直ると見ないよう、関わらない失敗より先に採る。
const CAUSE_ORDER: readonly CiFailureCause[] = [
  "base_combination",
  "pull_request",
  "undecided",
  "unrelated",
];

/**
 * ジョブごとの原因から、PR の失敗の原因を1つに決める。
 *
 * @param causes 失敗したジョブごとの原因。
 * @param baseAdvanced 取り込み先のブランチが、PR の分かれた所より進んでいるか。進んでいなければ、組み合わせの失敗は起きないので、決められないものとする。
 * @returns 原因。ジョブが1つもなければ、決められないものとする。
 */
export function combinedCause(
  causes: readonly CiFailureCause[],
  baseAdvanced: boolean,
): CiFailureCause {
  const checked = causes.map((cause) =>
    cause === "base_combination" && !baseAdvanced ? "undecided" : cause,
  );
  return CAUSE_ORDER.find((cause) => checked.includes(cause)) ?? "undecided";
}
