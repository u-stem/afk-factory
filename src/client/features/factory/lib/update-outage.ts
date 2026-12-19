import type { FactoryAnswers } from "@/client/features/factory/lib/factory-answers";
import { STALE_NOTICE_DELAY_MS } from "@/client/features/factory/lib/live-polling";

/**
 * サーバーが答えない間に、更新を待つのをやめるまでの長さ(ミリ秒)。
 *
 * 更新の間、サーバーは止まる。止まった後、起こし直されるまでに、道具の取得などで数分かかりうる。
 * 10分を過ぎても戻らないなら、更新が止まったものとして、端末で確かめてもらう。
 * 長さは、最後にサーバーが答えた時刻から数える。
 */
export const UPDATE_OUTAGE_LIMIT_MS = 10 * 60 * 1000;

/**
 * サーバーが答えない間の、更新の見せ方。
 *
 * - `none`: 更新のためのものではない。ふだんどおり、最後に読めた内容を出す
 * - `restarting`: 更新でサーバーが止まっている。更新中として出す
 * - `lost`: 長く答えない。戻らないものとして出す
 */
export type UpdateOutage = "none" | "restarting" | "lost";

/**
 * 最後に見た更新の状態と、サーバーの答えから、見せ方を決める。
 *
 * 更新の待ちか更新中を最後に見て、そのあとサーバーが答えないときだけ、`none` 以外にする。
 * 読み直しが1回だけ失敗したときは、更新中に替えない(`STALE_NOTICE_DELAY_MS`)。待ちの文が、一瞬だけ更新中に替わるのを防ぐため。
 *
 * @param input `kind` は最後に見た更新の状態の種類。`answers` はサーバーの答えの記録。`nowMs` は今の時刻。
 * @returns 見せ方。
 */
export function updateOutage(input: {
  readonly kind: string | null;
  readonly answers: FactoryAnswers;
  readonly nowMs: number;
}): UpdateOutage {
  const { kind, answers, nowMs } = input;
  if (kind !== "waiting" && kind !== "updating") return "none";
  if (!answers.failing || answers.answeredAt === null) return "none";
  const silentMs = nowMs - answers.answeredAt;
  if (silentMs >= UPDATE_OUTAGE_LIMIT_MS) return "lost";
  return silentMs >= STALE_NOTICE_DELAY_MS ? "restarting" : "none";
}

/**
 * 見せ方が次に変わる時刻(ミリ秒)。変わらないなら null。
 *
 * @param input `updateOutage` と同じ。
 */
export function nextOutageChangeAt(input: {
  readonly kind: string | null;
  readonly answers: FactoryAnswers;
  readonly nowMs: number;
}): number | null {
  const { kind, answers, nowMs } = input;
  if (kind !== "waiting" && kind !== "updating") return null;
  if (!answers.failing || answers.answeredAt === null) return null;
  const boundaries = [
    answers.answeredAt + STALE_NOTICE_DELAY_MS,
    answers.answeredAt + UPDATE_OUTAGE_LIMIT_MS,
  ];
  return boundaries.find((at) => at > nowMs) ?? null;
}
