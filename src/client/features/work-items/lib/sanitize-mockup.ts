import DOMPurify from "dompurify";

const LINKS: ReadonlySet<string> = new Set(["a", "area"]);

/**
 * 画面の見本の HTML から、外とつながりうるものを取り除く。
 *
 * 枠の隔離(`mockupDocument`)だけでは、次の2つが残る。どちらも、行き先の名前に、読んだ値を載せられる。
 *
 * - `<link>` の `preconnect` と `dns-prefetch`: 開いただけで外へつなぐ。CSP には、止める決まりがない
 * - リンクの行き先: ブラウザが先に名前を引くことがある。新しいタブで開く操作は、枠の隔離を通らない
 *
 * `<link>` と入れ子の枠は、DOMPurify の既定で消える。リンクは、行き先だけを消し、文字を残す。
 * 見本の中の場所を指すリンク(`#`)の行き先も消す。`srcdoc` では、アプリの URL を指すことになり、押すと枠が空になるためである。
 * `use` を許すのは、1回だけ書いたアイコンを、見本の中で使い回すためである。
 *
 * @param html 見本の HTML。
 * @returns 取り除いた HTML。`<html>` から始まる。
 */
export function sanitizeMockup(html: string): string {
  // 決まりを足すので、ほかの使い手と分けて、呼ぶたびに作る。
  const purifier = DOMPurify(window);
  purifier.addHook("afterSanitizeAttributes", (element) => {
    for (const name of ["href", "xlink:href"]) {
      const target = element.getAttribute(name);
      if (target === null) continue;
      if (LINKS.has(element.localName) || !target.startsWith("#")) {
        element.removeAttribute(name);
      }
    }
  });
  return purifier.sanitize(html, { WHOLE_DOCUMENT: true, ADD_TAGS: ["use"] });
}
