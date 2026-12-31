import { STATE_SWITCH_NAME } from "@/client/features/work-items/lib/mockup-places";

// 枠の中の文書に掛ける決まり。インラインの CSS と、埋め込んだ画像だけを許す。スクリプト、フォント、外への読み込みは、すべて止める。
const MOCKUP_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

// リンクの見た目。`sanitizeMockup` が行き先を消すので、ブラウザの既定の見た目が付かない。見本の CSS が、いつも勝つ書き方にする。
const LINK_STYLE =
  ":where(a){color:LinkText;text-decoration:underline;cursor:pointer}";

/** 番号の印の要素の名前。見本の CSS と重ならないよう、見本が使わない名前にする。 */
export const PLACE_MARK_TAG = "afk-mark";

// 番号の印の見た目。印は、幅も高さも場所も取らず、番号だけを、要素の左上に重ねて出す。
// `inline` のままにするのは、`inline-block` だと、要素の先頭に、空の行ができるためである。
// `flex` と `grid` の中の印は、1つ分の場所を取り、配置を崩す。そこで、位置を要素に結べるブラウザでは、配置から外して要素に結ぶ。
// 要素そのものが印の位置の基準(`position: relative` など)だと、結べない。そのときは、基準の左上の 0 に置く。
// 文の途中に置く要素の印だけは、結ばない(`NumberedElement` の `anchored`)。
// 印のある要素は、はみ出しを切らない。左上に出した番号が、切れて読めなくなるためである。文書の端の余白も、同じ理由で足す。
// 上に留まる状態の切り替えは、印より手前に出す。下を通る要素の番号が重なると、切り替えの番号に見えるためである。
// 印は見本の中の要素なので、見本の CSS に負けないよう、`!important` を付ける。
const MARK_STYLE = [
  "html{padding:10px 0 0 14px!important}",
  `:has(>${PLACE_MARK_TAG}:first-child){overflow:visible!important}`,
  `${PLACE_MARK_TAG}{all:initial!important;position:relative!important;display:inline!important;align-self:flex-start!important;font-size:0!important;line-height:0!important;vertical-align:top!important}`,
  `${PLACE_MARK_TAG}::after{all:initial!important;content:attr(data-n)!important;position:absolute!important;z-index:2147483646!important;top:-11px!important;left:calc(-14px + var(--afk-shift,0)*19px)!important;box-sizing:border-box!important;min-width:17px!important;padding:0 4px!important;border-radius:9px!important;background:#1c1917!important;box-shadow:0 0 0 1px #fff!important;color:#fff!important;font:600 10px/17px sans-serif!important;text-align:center!important;pointer-events:none!important}`,
  `fieldset:has(input[type="radio"][name="${STATE_SWITCH_NAME}"]):not(:has(fieldset)){z-index:2147483647!important}`,
  `@supports (anchor-name:--a){${PLACE_MARK_TAG}[data-anchored]{position:absolute!important;position-anchor:var(--afk-anchor)!important;top:anchor(top,0px)!important;left:anchor(left,0px)!important}}`,
].join("");

/**
 * 画面のモックアップの HTML を、隔離した枠(`iframe` の `srcdoc`)に渡す文書にする。
 *
 * 見本は、エージェントが書いた信頼しない HTML である。次の4つを重ねて、外へ通信させない。
 *
 * - 渡す前の `sanitizeMockup`: 先につなぐ指定と、リンクの行き先を取り除く
 * - 枠の `sandbox=""`: スクリプト、フォームの送信、新しいタブ、親のページの移動を止める
 * - この文書の CSP: 画像、CSS、フォント、入れ子の枠などの読み込みを止める
 * - アプリの `index.html` の `frame-src 'none'`: 枠の中のリンクを押したときの移動を止める
 *
 * CSP は、見本の文より先に置く。見本が `<!doctype html>` や `<head>` から始まっても、`<head>` の先頭に入り、最初から効く。
 * 後から来る `<!doctype html>` は、読み飛ばされる。先頭に自分の `<!doctype html>` を置くのは、古い互換の形で描かせないためである。
 *
 * @param html `sanitizeMockup` を通した見本の HTML。
 * @param numbered 番号の印(`numberMockup`)を含むか。省くと、含まない。
 * @returns `srcdoc` に渡す文書。
 */
export function mockupDocument(html: string, numbered = false): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${MOCKUP_CSP}"><style>${LINK_STYLE}${numbered ? MARK_STYLE : ""}</style>${html}`;
}
