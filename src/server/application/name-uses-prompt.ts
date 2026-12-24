import type { NameUses } from "@/server/domain/name-uses";
import {
  toSingleLine,
  type UntrustedPart,
} from "@/server/domain/untrusted-text";

// 1つの名前とパスを、頼みに写す長さの上限(コードポイント)。
const NAME_MAX = 100;
const PATH_MAX = 300;

const LABEL = "name-uses";

/**
 * 変えた名前の使用箇所を、区切りに入れる文にする。1つの名前を1行にする。
 *
 * 名前もパスも、リポジトリの中身が決めるので、信頼しないデータとして渡す。
 *
 * @param uses 集めた使用箇所。null か、どの名前も省いたときは、区切りを作らない。
 */
export function nameUsesPart(uses: NameUses | null): readonly UntrustedPart[] {
  if (uses === null || uses.names.length === 0) return [];
  const lines = uses.names.map(({ name, places, more }) => {
    const listed = places
      .map(({ path, line }) => `${toSingleLine(path, PATH_MAX)}:${line}`)
      .join(", ");
    const rest = more === 0 ? "" : ` (同じファイルに、ほか${more}か所)`;
    return `${toSingleLine(name, NAME_MAX)}: ${listed}${rest}`;
  });
  return [{ label: LABEL, text: lines.join("\n") }];
}

// 何を渡したかと、一覧の限りを伝える文。
// 理由: 一覧は綴りの一致だけで作るので、書かないと、載っていない場所には影響がないと読み、自分で探さなくなることがあるため。
// 消してよい条件: 一覧を渡すのをやめたとき。
// どの名前も使う場所が多すぎて省いたときも、そのことは伝える。影響の広い変更ほど、何も渡らないことになるため。
function givenText({ names, omitted }: NameUses, nonce: string): string {
  if (names.length === 0) {
    return `- 変えた名前のうち${omitted}個は、変更が触れていない、多くのファイルで使っています。使う場所は、自分で検索してください。`;
  }
  return `- <${LABEL}-${nonce}> の区切りの中は、変えた名前を、変更が触れていないファイルで使う場所です${omitted === 0 ? "" : `(ほか${omitted}個の名前は省略)`}。綴りだけで集めたので、漏れも無関係な場所もあります。`;
}

/**
 * レビューに、変えた名前の使用箇所を確かめさせる行。PR のレビューと、PR 前のレビューが共有する。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
// 理由: 書かないと、変更が触れていないファイルにある、合わせて直すべき場所を見落とすことがあるため。後から直した12組の PR のうち7組で、直した場所がこの一覧に入っていた。
// 消してよい条件: この行と一覧を外したレビューが見た変更で、触れていないファイルへの影響の見落としを、後の監査が指摘しないことを確かめたとき。
export function nameUsesReviewLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `${givenText(uses, nonce)}壊れる場所と、合わせて直す場所を探してください。`,
      ];
}

/**
 * PR の本文を書く段に、変えた名前の使用箇所を、影響の範囲の材料として渡す行。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
// 理由: 書かないと、影響の範囲を、作業中に読んだファイルの覚えだけで書くため。
// 消してよい条件: PR の型から、影響の範囲の欄がなくなったとき。
export function nameUsesPrTextLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `${givenText(uses, nonce)}影響の範囲には、動きが変わる場所だけを書いてください。`,
      ];
}
