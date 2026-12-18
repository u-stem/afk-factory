import { closeCodeFence } from "@/server/domain/markdown-code";

/**
 * エージェントが書いた PR の本文の、長さの上限(UTF-16 の単位の数)。
 *
 * GitHub の本文は65,536字までである。ファクトリーの節(初期設定の PR は最大でも約3万字)と、本文と、ファクトリーの記録が、合わせて入るように決める。
 * 初期設定の PR の文の形(`SETUP_PR_LIMITS`)も、この長さで本文を断る。
 * 実装の PR と初期設定の PR が、決まった形で返さなかったときと、上限に達したときの代わりの本文も、この長さに切る(`limitBody`)。
 */
export const PR_BODY_LIMIT = 16_000;

const BODY_CUT_NOTE = "（本文が長いため、ここで省略しました）";

/**
 * エージェントが書いた本文を、`PR_BODY_LIMIT` の長さに切り、開いたままのコードのフェンスを閉じる。
 *
 * 長さは、UTF-16 の単位で数える。GitHub の上限(65,536字)に収める見積もりが、この数え方だからである。
 * 切る位置がサロゲートペアの途中なら、前半の1単位を落とし、壊れた文字を残さない。
 * 本文の後に、ファクトリーの記録を足すので、フェンスが開いたままだと、記録がコードとして描かれる。切らなかった本文も閉じる(`closeCodeFence`)。
 * 切ったときは、閉じた後に、省略したと書く。
 *
 * @param body エージェントが書いた本文。
 * @returns 上限以内なら、フェンスを閉じた本文。超えれば、上限まで切り、フェンスを閉じ、省略の注記を足したもの。
 */
export function limitBody(body: string): string {
  if (body.length <= PR_BODY_LIMIT) return closeCodeFence(body);
  const cut = body.slice(0, PR_BODY_LIMIT);
  const whole = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
  return `${closeCodeFence(whole)}\n\n${BODY_CUT_NOTE}`;
}
