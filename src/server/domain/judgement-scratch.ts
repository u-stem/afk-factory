/**
 * 判断の使い捨てのフォルダを、残りとして消してよい古さ(ミリ秒)。
 *
 * 道具を渡さない判断(`judgeWithoutTools`)は、ログインの読み出し(10 秒ほど)と、時間の上限の間に終わる。
 * 起動のときの掃除は、これより古いフォルダだけを消す。動いている判断のフォルダを、決して残りと見ないため。
 */
export const JUDGEMENT_SCRATCH_STALE_MS = 12 * 60 * 1000;

/**
 * 判断の時間の上限(`timeoutMs`)に掛ける、古さの余裕の倍率。
 *
 * どの判断も、`timeoutMs` にこの倍率を掛けた値が、`JUDGEMENT_SCRATCH_STALE_MS` を超えてはならない。
 */
export const JUDGEMENT_SCRATCH_STALE_MARGIN = 8;
