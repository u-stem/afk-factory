/**
 * 現れたボタンが、ポインターで押されても受け付けない時間(ミリ秒)。
 *
 * OS のダブルクリックの間隔(多くは 500 ms まで)にそろえる。前のボタンへのダブルクリックの2回目が、同じ場所に現れたボタンを押さないようにするため。
 */
export const ACTION_ARRIVAL_GUARD_MS = 500;

/**
 * 操作のボタンが、押されたことを受け付けるかを決める。
 *
 * どのボタンも、ダブルクリックの2回目は受け付けない。
 * 入れ替わりや確認のダイアログで現れたボタンは、現れてから `ACTION_ARRIVAL_GUARD_MS` の間、ポインターの押下を受け付けない。
 * どちらも、前のボタンへのダブルクリックの2回目が、同じ場所に現れたボタンを押さないようにするため。
 * キーボードの押下(`detail` が 0)は、いつも受け付ける。押したボタンが消えた後に、フォーカスを新しいボタンへ移しているため。
 *
 * @param detail クリックの `detail`。キーボードでは 0、ポインターでは続けて押した回数。
 * @param sinceArrivalMs ボタンが現れてから経った時間(ミリ秒)。画面を開いたときからあるボタンは Infinity。
 */
export function acceptsActionClick(
  detail: number,
  sinceArrivalMs: number,
): boolean {
  if (detail === 0) return true;
  if (detail > 1) return false;
  return sinceArrivalMs >= ACTION_ARRIVAL_GUARD_MS;
}
