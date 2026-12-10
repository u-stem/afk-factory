/**
 * 見出しまでスクロールし、見出しへフォーカスを移す。目次の項目を押したときに使う。
 *
 * 運ぶ位置は、見出しの `scroll-margin-top` が決める。見出しが画面の上端に貼り付かず、右の欄の貼り付く位置(`Page` の `top-6`)と同じ高さに着く。
 * 上の帯(戻る、操作)は、貼り付かずスクロールで流れるので、見出しを隠さない。
 * フォーカスは、スクロールの後に、見出しへ移す。キーボードの人は、続きの Tab を、その見出しの次から始められる。読み上げは、見出しを読む。
 * フォーカスでは、スクロールしない(`preventScroll`)。目次の押した位置から、動きを減らす設定に合わせた動きで、運ぶため。
 * URL は変えない。ハッシュを足すと、履歴の項目が増え、「戻る」が直前の画面を見失うため(`app-shell.tsx` の「本文へ移動」と同じ理由)。
 *
 * @param id 見出しの `id`。
 * @param smooth true なら滑らかに動く。動きを減らす設定のときは false で、すぐ着く。
 * @returns 見出しが見つかったか。
 */
export function scrollToHeading(id: string, smooth: boolean): boolean {
  const heading = document.getElementById(id);
  if (heading === null) return false;
  heading.scrollIntoView({
    behavior: smooth ? "smooth" : "instant",
    block: "start",
  });
  heading.focus({ preventScroll: true });
  return true;
}
