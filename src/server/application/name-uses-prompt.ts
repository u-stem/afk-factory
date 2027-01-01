import type { NameUses } from "@/server/domain/name-uses";
import { PR_SECTIONS } from "@/server/domain/pr-sections";
import {
  toSingleLine,
  type UntrustedPart,
} from "@/server/domain/untrusted-text";

// 1つの名前とパスを、頼みに写す長さの上限(コードポイント)。
const NAME_MAX = 100;
const PATH_MAX = 300;

const LABEL = "name-uses";
const SIBLING_LABEL = "sibling-name-uses";

/**
 * 変えた名前の使用箇所を、区切りに入れる文にする。1つの名前を1行にする。
 *
 * 名前もパスも、リポジトリの中身が決めるので、信頼しないデータとして渡す。
 *
 * @param uses 集めた使用箇所。null なら、区切りを作らない。
 */
export function nameUsesPart(uses: NameUses | null): readonly UntrustedPart[] {
  return partOf(LABEL, uses);
}

/**
 * 分けたサブタスクのうち、ほかのサブタスクが変えた名前の使用箇所を、区切りに入れる文にする。形は `nameUsesPart` と同じである。
 *
 * @param uses 集めた使用箇所。null なら、区切りを作らない。
 * @returns 頼みに足す区切り。
 */
export function siblingNameUsesPart(
  uses: NameUses | null,
): readonly UntrustedPart[] {
  return partOf(SIBLING_LABEL, uses);
}

function partOf(
  label: string,
  uses: NameUses | null,
): readonly UntrustedPart[] {
  if (uses === null) return [];
  const lines = uses.names.map(({ name, places, more }) => {
    const listed = places
      .map(({ path, line }) => `${toSingleLine(path, PATH_MAX)}:${line}`)
      .join(", ");
    const rest = more === 0 ? "" : ` (同じファイルに、ほか${more}か所)`;
    return `${toSingleLine(name, NAME_MAX)}: ${listed}${rest}`;
  });
  if (uses.omitted.length > 0) {
    const omitted = uses.omitted.map((name) => toSingleLine(name, NAME_MAX));
    lines.push(`場所を省いた名前: ${omitted.join(", ")}`);
  }
  return [{ label, text: lines.join("\n") }];
}

// 何を渡したかと、一覧の限りを伝える文。
// 理由: 一覧は綴りの一致だけで作るので、書かないと、載っていない場所には影響がないと読み、自分で探さなくなることがあるため。
// 消してよい条件: 一覧を渡すのをやめたとき。
function givenText({ omitted }: NameUses, nonce: string): string {
  return `- <${LABEL}-${nonce}> の区切りの中は、変えた名前を、変更が触れていないファイルで使う場所です${omitted.length === 0 ? "" : `(ほか${omitted.length}個は名前だけ)`}。綴りだけで集めたので、漏れも無関係な場所もあります。`;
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
 * 修正の実行に、PR が変えた名前の使用箇所を渡す行。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
// 理由: 書かないと、依頼が指す場所だけを直し、同じ名前を使うほかの場所を壊すか、直し漏らすことがあるため。修正の後は、PR 前のレビューがない。
// 消してよい条件: この行と一覧を外した修正の後の再レビューが、触れていないファイルへの影響の見落としを指摘しないことを確かめたとき。
export function nameUsesRevisionLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `${givenText(uses, nonce)}直す前の PR から集めました。直しで動きが変わる場所と、合わせて直す場所がないかを確かめてください。`,
      ];
}

/**
 * 監査に、見直す PR が変えた名前の使用箇所を渡す行。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
// 理由: 書かないと、マージされた差分だけを読み、差分の外に残った直し漏れを見つけられないことがあるため。後から見つかった不具合は、影響の見落としがいちばん多かった。
// 消してよい条件: この行と一覧を外した監査が、差分の外の直し漏れを、同じだけ見つけることを確かめたとき。
export function nameUsesAuditLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `${givenText(uses, nonce)}見直す PR のマージのコミットで集めたので、今の行とはずれることがあります。この PR が壊した場所と、合わせて直すべきだったのに残っている場所を探してください。`,
      ];
}

/**
 * PR の本文を書く段に、変えた名前の使用箇所を、「起こりうること」の材料として渡す行。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
// 理由: 書かないと、動きが変わるほかの場所を、作業中に読んだファイルの覚えだけで書くため。
// 消してよい条件: PR の型から、「起こりうること」の欄がなくなったとき。
export function nameUsesPrTextLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `${givenText(uses, nonce)}使用箇所のうち、「${PR_SECTIONS.effects}」に挙げるのは、動きが変わる場所だけにしてください。`,
      ];
}

/**
 * 最後に着いたサブタスクのレビューに、ほかのサブタスクが変えた名前の使用箇所を渡す行。
 *
 * @param uses 集めた使用箇所。null なら、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 * @returns 頼みに足す行。
 */
// 理由: 書かないと、ほかのサブタスクが変えたものを、この変更や、どのサブタスクも触れていないファイルが前の形のまま使う場所を見落とすことがあるため。
// 消してよい条件: この行と一覧を外したレビューが見た最後のサブタスクで、合わさって壊れる場所の見落としを、後の監査が指摘しないことを確かめたとき。
export function siblingNameUsesLines(
  uses: NameUses | null,
  nonce: string,
): readonly string[] {
  return uses === null
    ? []
    : [
        `  - <${SIBLING_LABEL}-${nonce}> の区切りの中は、ほかのサブタスクが変えた名前を、そのサブタスクの変更が触れていないファイルで使う場所です。作業のフォルダの、今の中身から集めました。綴りだけで集めたので、漏れも無関係な場所もあります。`,
      ];
}
