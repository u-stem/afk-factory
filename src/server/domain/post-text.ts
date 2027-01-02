import {
  type LocalNames,
  replaceLocalFolders,
} from "@/server/domain/local-names";

// 行の区切りとして読む文字。CRLF、CR、NEL、垂直タブ、改ページ、行と段落の区切り。
const LINE_BREAKS = /\r\n|[\r\u0085\v\f\p{Zl}\p{Zp}]/gu;

// 取り除く文字。タブと改行を除く制御文字、見えない書式の文字、私用領域、対にならないサロゲート。
// - 双方向の制御(U+061C、U+200E、U+200F、U+202A から U+202E、U+2066 から U+2069)。文字の並びを、見かけと変える
// - ゼロ幅のスペース(U+200B)、単語の結合(U+2060 から U+2064)、廃止された書式(U+206A から U+206F)、BOM(U+FEFF)、ソフトハイフン(U+00AD)
// - 何も描かない詰め物(U+115F、U+1160、U+180E、U+3164、U+FFA0)と、注釈の記号(U+FFF9 から U+FFFB)
// - タグの文字(U+E0000 から U+E007F)。文に、見えない文字を隠せる
// ZWJ(U+200D)、ZWNJ(U+200C)、異体字選択子 U+FE0F は、絵文字と文字の組み立てに使うので、残す。
// 正規表現の文字は、見えないので、コードポイントの書き方(`\\u`)を、そのまま残す。整形が、見える文字に直さないよう、`String.raw` で書く。
const HIDDEN = new RegExp(
  String.raw`(?![\t\n])\p{Cc}|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u206A-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}\p{Co}\p{Cs}]`,
  "gu",
);

/**
 * 行の区切りを `\n` にそろえ、見えない文字を取り除く。
 *
 * タブと改行は、コードの字下げに使うので、残す。
 * 文を読む前に行う。見えない文字や、コメントで、語やパスを割られないため。
 *
 * @param text エージェントが書いた文。
 */
export function stripHidden(text: string): string {
  return text.replaceAll(LINE_BREAKS, "\n").replaceAll(HIDDEN, "");
}

/**
 * ファイルのパスを、GitHub に書く文にする。
 *
 * Markdown として読まない。見えない文字を取り除き、この Mac のフォルダのパスと、本名とコンピューターの名前を短い名前にして、前後の空白を除く。
 * コードの範囲に入れて書くので、`@types/node/…` のような `@` は、包まない。
 *
 * @param path ファイルのパス。
 * @param names この Mac の名前。
 */
export function preparePostPath(path: string, names: LocalNames): string {
  return replaceLocalFolders(stripHidden(path), names).trim();
}
