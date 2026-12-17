/**
 * 画面の動きが落ち着くまで待つ。
 *
 * 固定の時間だけ待つと、マシンが忙しいときに、動きの途中の姿が撮れる(ダイアログの出入り、高さの動きなど)。
 * motion の JS で動く動きは Web Animations に出ないので、動きの終わりを直接は知れない。
 * そこで、画面の見た目の指紋を毎フレーム取り、変わらない状態が続くまで待つ。
 * ページの中でも動かすので(`WAIT_FOR_STABLE`)、外の名前を参照しない。
 */

// 落ち着いたとみなすために、指紋が変わらない時間(ミリ秒)とフレーム数。両方を満たす。
const QUIET_MS = 300;
const QUIET_FRAMES = 8;

// 待つ時間の上限(ミリ秒)。回り続ける動きなどで落ち着かない画面を、いつまでも待たないため。
const LIMIT_MS = 5000;

/**
 * 指紋が変わらない状態が続くまで、フレームごとに指紋を取って待つ。
 *
 * ページの中でも動かすので、外の名前を参照しない。使う関数は引数で受け取る。
 *
 * @param sample 見た目の指紋を返す関数。
 * @param nextFrame 次のフレームまで待つ関数。
 * @param now 今の時刻(ミリ秒)を返す関数。
 * @param quietMs 指紋が変わらない時間の下限(ミリ秒)。
 * @param quietFrames 指紋が変わらないフレーム数の下限。
 * @param limitMs 待つ時間の上限(ミリ秒)。
 * @returns 上限までに落ち着けば true、落ち着かなければ false。
 */
export async function untilStable(
  sample: () => string,
  nextFrame: () => Promise<void>,
  now: () => number,
  quietMs: number,
  quietFrames: number,
  limitMs: number,
): Promise<boolean> {
  const startedAt = now();
  let last = sample();
  let changedAt = startedAt;
  let quiet = 0;
  while (now() - startedAt < limitMs) {
    await nextFrame();
    const current = sample();
    if (current !== last) {
      last = current;
      changedAt = now();
      quiet = 0;
      continue;
    }
    quiet += 1;
    if (quiet >= quietFrames && now() - changedAt >= quietMs) return true;
  }
  return false;
}

/**
 * ページの見た目の指紋を返す。要素の矩形と不透明度、スクロールの位置を並べた文字列。
 *
 * 回り続ける動きの要素(読み込みの印など)と、その中は除く。常に変わるので、落ち着かなくなるため。
 * 終わる動きは除かない。動いている間は矩形か不透明度が変わるので、指紋に現れる。
 * ページの中でも動かすので、外の名前を参照しない。
 */
export function sampleLayout(): string {
  const loops: Element[] = [];
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect)) continue;
    if (effect.getComputedTiming().iterations !== Infinity) continue;
    if (effect.target instanceof Element) loops.push(effect.target);
  }
  const parts: string[] = [`${window.scrollX},${window.scrollY}`];
  for (const element of Array.from(document.body.querySelectorAll("*"))) {
    if (loops.some((loop) => loop.contains(element))) continue;
    const box = element.getBoundingClientRect();
    const opacity = getComputedStyle(element).opacity;
    parts.push(
      `${box.left.toFixed(2)},${box.top.toFixed(2)},${box.width.toFixed(2)},${box.height.toFixed(2)},${opacity}`,
    );
  }
  return parts.join(";");
}

/**
 * ページで評価すると、画面が落ち着くまで待ち、落ち着いたかを返す式。
 *
 * 時間内に落ち着かなければ false を返す。
 */
export const WAIT_FOR_STABLE = `(${untilStable.toString()})(${sampleLayout.toString()}, () => new Promise((resolve) => requestAnimationFrame(() => resolve())), () => performance.now(), ${QUIET_MS}, ${QUIET_FRAMES}, ${LIMIT_MS})`;

/**
 * 決めた時間だけ待ってから、画面が落ち着くまで待つ。
 *
 * 決めた時間は、動きが始まるまでの遅れ(指紋がまだ変わらない間)を越えるために置く。
 * 時間内に落ち着かなくても、失敗にはしない。呼ぶ側が、画像の名前を集めて、最後に一覧で知らせる(`unsettledReport`)。
 *
 * @param view 撮るページ。
 * @param minMs 先に待つ時間(ミリ秒)。
 * @returns 時間内に落ち着いたか。
 */
export async function settle(
  view: Bun.WebView,
  minMs: number,
): Promise<boolean> {
  await Bun.sleep(minMs);
  return (await view.evaluate(WAIT_FOR_STABLE)) === true;
}

/**
 * 落ち着かなかった画像の一覧を、実行の終わりに出す文にする。
 *
 * 撮った画像が、動きの途中の姿かもしれないことを知らせるため。撮った画像の数が多く、1枚ごとの警告は埋もれるので、1つにまとめる。
 *
 * @param names 落ち着かなかった画像の名前。撮った順。
 * @param total 撮った画像の数。
 * @returns 改行で区切った文。落ち着かなかった画像がなければ undefined。
 */
export function unsettledReport(
  names: readonly string[],
  total: number,
): string | undefined {
  if (names.length === 0) return undefined;
  return [
    `${names.length} of ${total} images did not settle within ${LIMIT_MS} ms; they may show an animation midway:`,
    ...names.map((name) => `  ${name}`),
  ].join("\n");
}
