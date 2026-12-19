import type { FactoryAnswers } from "@/client/features/factory/lib/factory-answers";

/**
 * サーバーが答えない間に、更新を待つのをやめるまでの長さ(ミリ秒)。
 *
 * 更新の間、サーバーは止まる。止まった後、起こし直されるまでに、道具の取得などで数分かかりうる。
 * 10分を過ぎても戻らないなら、更新が止まったものとして、端末で確かめてもらう。
 * 長さは、答えなくなった時刻(`FactoryAnswers.failingSince`)から数える。
 * 最後に答えた時刻から数えると、ふたを閉じていた間も数えて、開いた直後に「戻らない」と出てしまう。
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

// 更新の待ちか更新中を、最後に見ていて、2回続けて答えなかったときだけ、更新で止まっているとみなす。
// 1回だけの失敗で、待ちの文が、更新中に替わって、すぐ戻るのを防ぐため。
function outageSince(input: {
  readonly kind: string | null;
  readonly answers: FactoryAnswers;
}): number | null {
  const { kind, answers } = input;
  if (kind !== "waiting" && kind !== "updating") return null;
  return answers.failures >= 2 ? answers.failingSince : null;
}

/**
 * 最後に見た更新の状態と、サーバーの答えから、見せ方を決める。
 *
 * @param input `kind` は最後に見た更新の状態の種類。`answers` はサーバーの答えの記録。`nowMs` は今の時刻。
 * @returns 見せ方。
 */
export function updateOutage(input: {
  readonly kind: string | null;
  readonly answers: FactoryAnswers;
  readonly nowMs: number;
}): UpdateOutage {
  const since = outageSince(input);
  if (since === null) return "none";
  return input.nowMs - since >= UPDATE_OUTAGE_LIMIT_MS ? "lost" : "restarting";
}

/**
 * 見せ方が次に変わる時刻(ミリ秒)。変わらないなら null。
 *
 * 更新中に替わるのは、2回目の失敗のときで、答えの記録の変化として届く。ここでは、戻らないに替わる時刻だけを返す。
 *
 * @param input `updateOutage` と同じ。
 */
export function nextOutageChangeAt(input: {
  readonly kind: string | null;
  readonly answers: FactoryAnswers;
  readonly nowMs: number;
}): number | null {
  const since = outageSince(input);
  if (since === null) return null;
  const at = since + UPDATE_OUTAGE_LIMIT_MS;
  return at > input.nowMs ? at : null;
}
