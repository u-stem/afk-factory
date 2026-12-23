import type { CheckJob } from "@/server/domain/commit-checks";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/** 1つのジョブについて、頼みに入れるログの長さの上限(コードポイント)。省いた印の行も数える。 */
export const CI_JOB_LOG_MAX = 8000;

/** 1つの頼みに入れる、すべてのジョブのログの長さの上限(コードポイント)。 */
export const CI_JOB_LOGS_TOTAL_MAX = 24_000;

/** 1回の準備か、CI の結果を読み直す再開で、ログを読むジョブの数の上限。 */
export const CI_JOB_LOG_COUNT_MAX = 10;

/** ログの1行の長さの上限(コードポイント)。1行の長い出力が、枠を使い切らないため。 */
export const CI_JOB_LOG_LINE_MAX = 500;

/** 切ったログを渡す、いちばん小さい枠(コードポイント)。これより小さい残りの枠には、読める量が入らないので、渡さない。 */
export const CI_JOB_LOG_MIN = 1000;

/** ジョブのステップ1つ。時刻は秒の単位で、分からなければ null。 */
export type CiJobStep = {
  readonly name: string;
  /** GitHub の語のまま。終わっていなければ null。 */
  readonly conclusion: string | null;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
};

/** ログから切り出した、失敗したステップの行。 */
export type FailedStepLog = {
  /** 切り出したステップの名前。空なら、ステップを見分けられず、ログ全体を使った。 */
  readonly steps: readonly string[];
  readonly lines: readonly string[];
  /** 長すぎる行を切ったか。 */
  readonly clipped: boolean;
};

// 切り出すステップの結論。時間切れで止まったジョブは、止まったステップが `cancelled` になる。
const FAILED_STEP_CONCLUSIONS: ReadonlySet<string> = new Set([
  "failure",
  "timed_out",
  "cancelled",
]);

// 行頭の時刻。
const LINE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;

// 時刻の、秒までの長さ。ここまでを、ステップの時刻と、文字列のまま比べる。
const SECOND_LENGTH = "2026-01-01T00:00:00".length;

// 失敗したステップの最後に、ランナーが書く行。
const STEP_END = /^##\[error\]Process completed with exit code/;

// 通ったテストの行。名前に `error` や `failed` を含むことが多いので、印の行として数えない。印の行の前後としても、末尾としても足さない。
const PASSED_LINE = /^\s*(?:\(pass\)|[✓✔√]|ok \d|PASS\b|--- PASS)/;

// 失敗を名指しする行。GitHub Actions、bun test、Playwright、Jest、Go、pytest、TAP の形である。
const STRONG_LINE =
  /^##\[error\]|(?:^|\s)\(fail\)\s|^\s*[✘✗✖✕×]\s|^\s*\d+\) .*›|^\s*●\s|^\s*--- FAIL|^\s*FAIL(?:ED)?\b|^not ok \d/;

// 失敗に関わるかもしれない行。403 などは、取得の失敗である。
const WEAK_LINE =
  /error|fail(?:ed|ure)|exception|panic|fatal|denied|forbidden|timed? ?out|expected|received|\b(?:40[1349]|429|50[0234])\b/i;

// 印の行に添える、前と後ろの行数。`bun test` は、理由を `(fail)` の前に出すので、前を長くする。
const STRONG_CONTEXT = { before: 20, after: 15 };
const WEAK_CONTEXT = { before: 2, after: 2 };

type TimedLine = { readonly time: string | null; readonly text: string };

// 行に分け、時刻を外す。時刻のない行(CR で上書きする出力など)は、前の行の時刻を引き継ぐ。
function timedLines(text: string): TimedLine[] {
  let time: string | null = null;
  return stripInvisibleCharacters(text)
    .trimEnd()
    .split("\n")
    .map((line) => {
      const match = LINE_TIME.exec(line);
      if (match === null) return { time, text: line };
      time = line.slice(0, SECOND_LENGTH);
      return { time, text: line.slice(match[0].length) };
    });
}

function secondOf(date: Date): string {
  return date.toISOString().slice(0, SECOND_LENGTH);
}

// ステップの行の範囲(終わりを含まない)。行がなければ undefined。
// 時刻は秒の単位なので、終わりと同じ秒の行には、次のステップの行が混ざる。ランナーがその秒に終わりの行を書いていれば、そこで切る。2つ以上あれば、最後で切る。
// 終わりより前の秒にある終わりの行では、切らない。後ろに、このステップの行が続くことがあるため。
// 始まりと終わりが同じ秒なら、終わりの行が前のステップのものか見分けられないので、切らない。次のステップの行が混ざっても、このステップの行を失わないほうを選ぶ。
function rangeOf(
  lines: readonly TimedLine[],
  startedAt: Date,
  completedAt: Date,
): readonly [number, number] | undefined {
  const [first, last] = [secondOf(startedAt), secondOf(completedAt)];
  const inside = ({ time }: TimedLine) =>
    time !== null && time >= first && time <= last;
  const from = lines.findIndex(inside);
  if (from === -1) return undefined;
  const to = lines.findLastIndex(inside);
  const end =
    first === last
      ? -1
      : lines.findLastIndex(
          ({ time, text }) => time === last && STEP_END.test(text),
        );
  return [from, (end === -1 ? to : end) + 1];
}

// 長い行を、上限の長さに切る。1コードポイントは多くても2単位なので、極端に長い行も、先頭だけを数える。
function clipLine(line: string): string {
  const points = Array.from(line.slice(0, 2 * CI_JOB_LOG_LINE_MAX + 1));
  return points.length <= CI_JOB_LOG_LINE_MAX
    ? line
    : `${points.slice(0, CI_JOB_LOG_LINE_MAX - 1).join("")}…`;
}

/**
 * ジョブのログから、失敗したステップの行を切り出す。
 *
 * 見えない文字を除き、行頭の時刻を外し、長い行を切る。端末の色の指定は、先に除いておく(アダプターが除く)。
 *
 * @param text ジョブのログの全体。
 * @param steps ジョブのステップ。
 * @returns 失敗したステップの行。どの失敗したステップの行も見分けられなければ、ログ全体の行。
 */
export function failedStepLog(
  text: string,
  steps: readonly CiJobStep[],
): FailedStepLog {
  const all = timedLines(text);
  const found: string[] = [];
  const kept = new Set<number>();
  for (const { name, conclusion, startedAt, completedAt } of steps) {
    if (conclusion === null || !FAILED_STEP_CONCLUSIONS.has(conclusion)) {
      continue;
    }
    const range =
      startedAt === null || completedAt === null
        ? undefined
        : rangeOf(all, startedAt, completedAt);
    if (range === undefined) continue;
    found.push(name);
    for (let index = range[0]; index < range[1]; index += 1) kept.add(index);
  }
  const chosen =
    kept.size === 0 ? all : all.filter((_line, index) => kept.has(index));
  const lines = chosen.map((line) => clipLine(line.text));
  return {
    steps: found,
    lines: lines.every((line) => line === "") ? [] : lines,
    clipped: lines.some((line, index) => line !== chosen[index]?.text),
  };
}

function lengthOf(text: string): number {
  return Array.from(text).length;
}

/**
 * 行を改行でつないだ長さ(コードポイント)を数える。
 *
 * @param lines ログの行。
 */
export function logLength(lines: readonly string[]): number {
  return lines.reduce(
    (total, line) => total + lengthOf(line) + 1,
    lines.length === 0 ? 0 : -1,
  );
}

function omittedMark(count: number): string {
  return `[${count}行を省略]`;
}

// 枠の内側で、残す行を1つずつ足す。省いた所の印の分も、枠に数える。
// 印は、いちばん長いもの(全部の行を省いたとき)の長さで数えるので、実際の長さは、数えた長さを超えない。
function createPicker(lines: readonly string[]) {
  const mark = lengthOf(omittedMark(lines.length)) + 1;
  const kept = new Set<number>();
  const isKeptOrOutside = (index: number) =>
    index < 0 || index >= lines.length || kept.has(index);
  // 初めは、全部を省いた印が1つある。
  let used = mark;
  return {
    kept,
    // 行を足す。枠を超えるなら、足さずに false を返す。範囲の外と、足してある行は true。
    add(index: number, max: number): boolean {
      const line = lines[index];
      if (line === undefined || kept.has(index)) return true;
      const gaps =
        (isKeptOrOutside(index - 1) ? 0 : 1) +
        (isKeptOrOutside(index + 1) ? 0 : 1);
      const next = used + lengthOf(line) + 1 + (gaps - 1) * mark;
      if (next > max) return false;
      kept.add(index);
      used = next;
      return true;
    },
  };
}

type Picker = ReturnType<typeof createPicker>;

// 印の行の前後を、近い行から足す。どの印の行にも、前と後ろの1行ずつを順番に足し、1周したら、次に近い行へ進む。
// 印の行を1つずつ済ませると、先の印の行の前後が枠を使い切り、後ろにまとまって出る理由が残らないため。
// 枠に入らない行に当たったら、その側はそこで止める。
// 通ったテストの行は飛ばす。並行に流れたテストの行が、落ちたテストの行を囲み、理由の枠を使い切るため。飛ばした行も、前後の行数に数える。
function addContexts(
  picker: Picker,
  lines: readonly string[],
  centers: readonly number[],
  context: { readonly before: number; readonly after: number },
  max: number,
): void {
  const add = (index: number) =>
    PASSED_LINE.test(lines[index] ?? "") || picker.add(index, max);
  // まだ足せる側。
  let open = centers.flatMap((center) => [
    { center, direction: -1, count: context.before },
    { center, direction: 1, count: context.after },
  ]);
  for (let step = 1; open.length > 0; step += 1) {
    open = open.filter(
      ({ center, direction, count }) =>
        step <= count && add(center + direction * step),
    );
  }
}

// 先頭と末尾から、交互に並べる。枠が途中で尽きても、ログの前と後ろの、どちらの印の行も残すため。
// Playwright は、落ちたテストの一覧(`✘`)を先に、理由の付いた見出し(`1) … ›`)を後ろに出す。
function fromBothEnds(indexes: readonly number[]): number[] {
  const half = Math.ceil(indexes.length / 2);
  const back = indexes.slice(half).toReversed();
  return indexes
    .slice(0, half)
    .flatMap((index, at) => [index, ...back.slice(at, at + 1)]);
}

function indexesOf(
  lines: readonly string[],
  matches: (line: string) => boolean,
): number[] {
  return lines.flatMap((line, index) => (matches(line) ? [index] : []));
}

// 残す行を元の順に並べ、省いた所に行数を書く。
function joinKept(lines: readonly string[], kept: ReadonlySet<number>): string {
  const written: string[] = [];
  let omitted = 0;
  const closeGap = () => {
    if (omitted > 0) written.push(omittedMark(omitted));
    omitted = 0;
  };
  lines.forEach((line, index) => {
    if (!kept.has(index)) {
      omitted += 1;
      return;
    }
    closeGap();
    written.push(line);
  });
  closeGap();
  return written.join("\n");
}

/**
 * ログの行を、上限の内側で選ぶ。
 *
 * 上限に入らないときは、次の順に選び、元の順に並べる。落ちたテストの名前と理由は、ログの途中にあり、末尾だけを残すと消えるため。
 * 1. 失敗を名指しする行(強い印)。上限の半分まで
 * 2. 強い印の前後。どの強い印にも、近い行から順番に足す
 * 3. 失敗に関わるかもしれない行(弱い印)と、その前後
 * 4. 末尾から前へ
 *
 * 1から3の印の行は、ログの先頭と末尾から交互に取る。2から4では、通ったテストの行を足さない。
 *
 * @param lines ログの行。
 * @param max 長さの上限(コードポイント)。`CI_JOB_LOG_MIN` 以上を渡す。
 * @returns 選んだ文と、行を省いたか。
 */
export function pickLogLines(
  lines: readonly string[],
  max: number,
): { readonly text: string; readonly cut: boolean } {
  if (logLength(lines) <= max) return { text: lines.join("\n"), cut: false };
  const picker = createPicker(lines);
  const strong = fromBothEnds(
    indexesOf(
      lines,
      (line) => STRONG_LINE.test(line) && !PASSED_LINE.test(line),
    ),
  );
  for (const index of strong) {
    // 枠が小さく、最初の1行が半分に入らないときも、1行は残す。
    // 入らない長い行は飛ばす。後ろにある、短い名前の行を残すため。
    picker.add(index, picker.kept.size === 0 ? max : max / 2);
  }
  const named = strong.filter((index) => picker.kept.has(index));
  addContexts(picker, lines, named, STRONG_CONTEXT, max);
  const weak = fromBothEnds(
    indexesOf(lines, (line) => WEAK_LINE.test(line) && !PASSED_LINE.test(line)),
  );
  for (const index of weak) {
    if (!picker.add(index, max)) break;
    addContexts(picker, lines, [index], WEAK_CONTEXT, max);
  }
  const rest = indexesOf(lines, (line) => !PASSED_LINE.test(line));
  for (const index of rest.toReversed()) {
    if (!picker.add(index, max)) break;
  }
  return { text: joinKept(lines, picker.kept), cut: true };
}

/**
 * 失敗したジョブのうち、ほかの失敗の後に始まったもの(後続)を見分ける。
 *
 * 結果をまとめるだけのジョブは、まとめる相手が終わってから始まる。ジョブどうしの前後(`needs`)は API から分からないので、時刻で見分ける。
 *
 * @param jobs 失敗したジョブ。
 * @returns `jobs` と同じ順の、後続か。実行か時刻が分からないジョブは、後続としない。
 */
export function laterJobs(jobs: readonly CheckJob[]): readonly boolean[] {
  return jobs.map(({ runId, startedAt }, index) =>
    jobs.some(
      (other, at) =>
        at !== index &&
        runId !== null &&
        other.runId === runId &&
        startedAt !== null &&
        other.completedAt !== null &&
        startedAt.getTime() >= other.completedAt.getTime(),
    ),
  );
}

// 短い順のログの長さから、枠を受け取るログの数を決める。
// 全部が入るか、`CI_JOB_LOG_MIN` 以上の枠を取れる数だけにする。全員で等しく分けると、どの枠も小さすぎて、残りがあるのに、どのログも渡らないため。
function servedCount(lengths: readonly number[], room: number): number {
  let needed = 0;
  const over = lengths.findIndex((length) => {
    needed += Math.min(length, CI_JOB_LOG_MIN);
    return needed > room;
  });
  return over === -1 ? lengths.length : over;
}

/**
 * 全体の上限を、ジョブごとの枠に分ける。
 *
 * 後続でないジョブが先に取り、後続は残りだけを使う。同じ側のジョブどうしは等しく分け、使い切らないジョブの余りを、足りないジョブに回す。
 * 等しく分けた枠が `CI_JOB_LOG_MIN` を下回るときは、枠を受け取るジョブを、ログの短いものから、入る数だけにする。
 *
 * @param jobs ジョブごとの、ログの長さ(コードポイント。1以上)と、後続か。
 * @returns `jobs` と同じ順の、ジョブと枠(コードポイント)。枠は、ログの長さも、1つのジョブの上限も超えない。0なら、枠を受け取れなかった。0でなければ、ログの全部が入るか、`CI_JOB_LOG_MIN` 以上である。
 */
export function allotLogLengths<
  T extends { readonly length: number; readonly later: boolean },
>(jobs: readonly T[]): readonly { readonly job: T; readonly share: number }[] {
  let rest = CI_JOB_LOGS_TOTAL_MAX;
  const shares = new Map<number, number>();
  for (const later of [false, true]) {
    // 短いものから取ると、余りが、後に取る長いものに回る。
    const order = jobs
      .map(({ length, later: isLater }, index) => ({ length, isLater, index }))
      .filter(({ isLater }) => isLater === later)
      .toSorted((a, b) => a.length - b.length);
    const served = servedCount(
      order.map(({ length }) => length),
      rest,
    );
    order.slice(0, served).forEach(({ length, index }, at) => {
      const share = Math.min(
        length,
        CI_JOB_LOG_MAX,
        Math.floor(rest / (served - at)),
      );
      rest -= share;
      shares.set(index, share);
    });
  }
  return jobs.map((job, index) => ({ job, share: shares.get(index) ?? 0 }));
}
