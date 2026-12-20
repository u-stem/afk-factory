import { formatReleaseTime } from "@/shared/date-format";
import { formatMinutes, formatUsd } from "@/shared/duration";

/**
 * 時刻の欄の幅の種類。
 *
 * - `time`: 時刻だけ(`9:05`)
 * - `date`: 日付と時刻(`12月19日 22:05`)
 * - `year`: 年と日付と時刻(`2025年12月31日 22:05`)
 */
export type TimeColumn = "time" | "date" | "year";

/** 時刻の欄に出すもの。 */
export type RowTime = {
  readonly text: string;
  /** `<time>` の `dateTime`。 */
  readonly iso: string;
};

/**
 * 要約の時刻の欄の幅を、離席ごとに1つ決める。
 *
 * 行の時刻は、離席の期間の中にあるので、始めの時刻の書き方が、いちばん長い。
 * 行ごとに決めると、今日の行と昨日の行で、時刻の位置がずれるため、始めの時刻で決める。
 *
 * @param startedAt 離席を始めた時刻。
 * @param now 今の時刻。今日かと今年かの判断に使う。
 */
export function timeColumnOf(startedAt: Date, now: Date): TimeColumn {
  const text = formatReleaseTime(startedAt, now);
  if (text.includes("年")) return "year";
  return text.includes("月") ? "date" : "time";
}

/**
 * 行の起きた時刻を、欄の文にする。今日のうちなら、時刻だけにする。
 *
 * @param at 起きた時刻(ISO 8601)。記録から分からなければ null。
 * @param now 今の時刻。
 * @returns 欄の文と日時。時刻が分からなければ null。
 */
export function rowTimeOf(at: string | null, now: Date): RowTime | null {
  if (at === null) return null;
  const date = new Date(at);
  return { text: formatReleaseTime(date, now), iso: date.toISOString() };
}

/**
 * 画面の見出しの下の1行を作る。離れていた時刻と長さ、ファクトリーが動いた時間と費用。
 *
 * @param summary 終えた離席の始めと終わりの時刻と、作業の時間と費用。作業がなければ null。
 * @param now 今の時刻。今日かと今年かの判断に使う。
 */
export function headerTextOf(
  summary: {
    readonly startedAt: Date;
    readonly endedAt: Date;
    readonly work: {
      readonly workMs: number;
      readonly costUsd: number;
    } | null;
  },
  now: Date,
): string {
  const { startedAt, endedAt, work } = summary;
  const left = `${formatReleaseTime(startedAt, now)} から ${formatReleaseTime(endedAt, now)} まで ${formatMinutes(endedAt.getTime() - startedAt.getTime())}`;
  return work === null
    ? left
    : `${left} · ファクトリーの作業 ${formatMinutes(work.workMs)} · ${formatUsd(work.costUsd)}`;
}
