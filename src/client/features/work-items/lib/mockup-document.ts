// 枠の中の文書に掛ける決まり。インラインの CSS と、埋め込んだ画像だけを許す。スクリプト、フォント、外への読み込みは、すべて止める。
const MOCKUP_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/**
 * 画面の見本の HTML を、隔離した枠(`iframe` の `srcdoc`)に渡す文書にする。
 *
 * 見本は、エージェントが書いた信頼しない HTML である。次の3つを重ねて、外へ通信させない。どれか1つを外すと、通信が漏れる。
 *
 * - 枠の `sandbox=""`: スクリプト、フォームの送信、新しいタブ、親のページの移動を止める
 * - この文書の CSP: 画像、CSS、フォント、入れ子の枠などの読み込みを止める
 * - アプリの `index.html` の `frame-src 'none'`: 枠の中のリンクを押したときの移動を止める
 *
 * CSP は、見本の文より先に置く。見本が `<!doctype html>` や `<head>` から始まっても、`<head>` の先頭に入り、最初から効く。
 * 後から来る `<!doctype html>` は、読み飛ばされる。先頭に自分の `<!doctype html>` を置くのは、古い互換の形で描かせないためである。
 *
 * @param html 見本の HTML。
 * @returns `srcdoc` に渡す文書。
 */
export function mockupDocument(html: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${MOCKUP_CSP}">${html}`;
}
