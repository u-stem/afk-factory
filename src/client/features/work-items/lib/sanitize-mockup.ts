import DOMPurify from "dompurify";

import { PLACE_MARK_TAG } from "@/client/features/work-items/lib/mockup-document";
import {
  type MockupPlace,
  type MockupPlaceGroup,
  numberPlaces,
} from "@/client/features/work-items/lib/mockup-places";

const LINKS: ReadonlySet<string> = new Set(["a", "area"]);

// 見本の中の場所(アイコンの使い回し)と、埋め込んだ画像。どちらも、外へつながない。
const INSIDE = /^(?:#|data:image\/)/;

/**
 * 画面のモックアップの HTML から、外とつながりうるものを取り除く。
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
  // DOMPurify は、中に `<` と英字が続く `<style>` を、丸ごと消す。コメントや埋め込んだ SVG に当たるので、同じ意味の CSS の書き方に替えておく。
  purifier.addHook("uponSanitizeElement", (node) => {
    if (node.nodeName.toLowerCase() === "style") {
      node.textContent = (node.textContent ?? "").replaceAll("<", "\\3C ");
    }
  });
  purifier.addHook("afterSanitizeAttributes", (element) => {
    for (const name of ["href", "xlink:href"]) {
      const target = element.getAttribute(name);
      if (target === null) continue;
      if (LINKS.has(element.localName) || !INSIDE.test(target)) {
        element.removeAttribute(name);
      }
    }
  });
  return purifier.sanitize(html, {
    WHOLE_DOCUMENT: true,
    ADD_TAGS: ["use"],
    // 既定では、`close` や `title` などの `id` を、ページのスクリプトを守るために消す。枠の中ではスクリプトが動かず、アイコンの参照が切れるだけなので、残す。
    SANITIZE_DOM: false,
  });
}

/**
 * 画面のモックアップの、注文で指せる要素に、番号の印を付ける。
 *
 * 印に入れるのは番号だけである。見本の文は入れない。
 * 場所の断片(`html`)は、印を付ける前の要素から取る。
 *
 * @param html `sanitizeMockup` を通した見本の HTML。
 * @returns 印を付けた HTML 、番号の順の場所 `places`、それを見出しごとに分けた `groups`。番号を振る要素がなければ、場所は空である。
 */
export function numberMockup(html: string): {
  readonly html: string;
  readonly places: readonly MockupPlace[];
  readonly groups: readonly MockupPlaceGroup[];
} {
  // `DOMParser` の文書は、スクリプトも読み込みも動かさない。
  const { documentElement: root } = new DOMParser().parseFromString(
    html,
    "text/html",
  );
  const { numbered, groups } = numberPlaces<Element>(root);
  for (const { element, place, before, anchored, shift } of numbered) {
    const mark = root.ownerDocument.createElement(PLACE_MARK_TAG);
    mark.setAttribute("data-n", String(place.number));
    const anchor = `--afk-place-${place.number}`;
    mark.setAttribute("style", `--afk-shift:${shift};--afk-anchor:${anchor}`);
    if (anchored) {
      mark.setAttribute("data-anchored", "");
      const style = element.getAttribute("style");
      element.setAttribute(
        "style",
        `${style === null ? "" : `${style};`}anchor-name:${anchor}`,
      );
    }
    if (before) element.before(mark);
    else element.prepend(mark);
  }
  return {
    html: root.outerHTML,
    places: numbered.map(({ place }) => place),
    groups,
  };
}
