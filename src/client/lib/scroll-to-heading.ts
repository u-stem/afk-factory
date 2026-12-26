/**
 * 見出しまでスクロールし、見出しへフォーカスを移す。目次の項目を押したときに使う。
 *
 * 運ぶ位置は、CSS が決める。目次の貼り付く位置と同じ高さに着き、画面の上端に貼り付かない。
 * - 上の帯が留まる画面: 画面のスクロールの余白(`index.css` の `scroll-padding-top`)。見出しが帯に隠れない
 * - 帯が流れる画面(ドキュメント): 見出しの `scroll-margin-top`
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
