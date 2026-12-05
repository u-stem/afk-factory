import { shouldFocusAfterWait } from "@/client/lib/arrival-focus";
import { isFocusLost } from "@/client/lib/main-content";

// 移す先が読み上げに戻るのを待つ、いちばん長い時間(ミリ秒)。
// 閉じる動きのうち最も長い、スマホの幅の引き出し(0.3 秒)に、余裕を足した。
// これを過ぎても戻らなければ、何かが開いたままなので、移さずにやめる。後から不意にフォーカスを引き戻さないため。
const SHOWN_WAIT_LIMIT_MS = 1000;

/**
 * `element` が読み上げから外れていなければ、すぐに `callback` を呼ぶ。外れていれば、外れ終わったときに一度だけ呼ぶ。
 *
 * Radix のダイアログと引き出しは、開いている間、自分の外側に `aria-hidden` を付け、閉じる動きが終わってから外す。
 * 付ける先は、本文そのものとは限らない(読み上げの領域 `aria-live` を含む要素には付けず、その子に付ける)。
 * そこで、`element` を覆う `aria-hidden` の祖先を見張る。外れた後に別の祖先がまだ覆っていれば、そちらを見張る。
 * 待つ間にフォーカスが動いたら、外れ終わっても呼ばない(決め方は `shouldFocusAfterWait`)。
 * `SHOWN_WAIT_LIMIT_MS` を過ぎたら、呼ばずに見張りをやめる。
 * 画面を移ったときの枠(`useFocusOnNavigation`)と、コマンドパレットが閉じた後に欄へ移すとき(`useFocusOnOpenRequest`)に使う。
 *
 * @param element フォーカスを移す先の要素。
 * @param callback フォーカスを移す関数。
 * @returns 見張りをやめる関数。呼んだ後は `callback` を呼ばない。エフェクトの後片付けに返す。
 */
export function whenShownToScreenReaders(
  element: HTMLElement,
  callback: () => void,
): () => void {
  if (element.closest('[aria-hidden="true"]') === null) {
    callback();
    return () => undefined;
  }
  const startedOn = document.activeElement;
  let movedDuringWait = false;
  const onFocusIn = () => {
    movedDuringWait = true;
  };
  const observer = new MutationObserver(() => watch());
  const stop = () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn, true);
    clearTimeout(timer);
  };
  const watch = () => {
    observer.disconnect();
    const hidden = element.closest('[aria-hidden="true"]');
    if (hidden !== null) {
      observer.observe(hidden, {
        attributes: true,
        attributeFilter: ["aria-hidden"],
      });
      return;
    }
    stop();
    const focus = shouldFocusAfterWait({
      startedOn,
      now: document.activeElement,
      nowLost: isFocusLost(document.activeElement),
      movedDuringWait,
    });
    if (focus) callback();
  };
  const timer = setTimeout(stop, SHOWN_WAIT_LIMIT_MS);
  document.addEventListener("focusin", onFocusIn, true);
  watch();
  return stop;
}
