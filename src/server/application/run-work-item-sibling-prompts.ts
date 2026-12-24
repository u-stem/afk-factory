import {
  siblingNameUsesLines,
  siblingNameUsesPart,
} from "@/server/application/name-uses-prompt";
import type {
  CombinedChanges,
  MissingChangeReason,
  SiblingChange,
} from "@/server/application/run-work-item-siblings";
import {
  toSingleLine,
  type UntrustedPart,
} from "@/server/domain/untrusted-text";
import { TITLE_MAX_LENGTH } from "@/server/domain/work-item";

const LABEL = "sibling-changes";
const IMPACT_LABEL = "parent-impact";

const MISSING_TEXTS: Record<MissingChangeReason, string> = {
  deleted: "ごみ箱にあるので、変更は渡しません",
  canceled: "中止したので、変更は渡しません",
  unrecorded:
    "変更の範囲の記録がないので、渡せません。マージ済みなら、作業のフォルダに入っています",
  unreadable: "変更を読めなかったので、渡せません",
};

function changeLine(change: SiblingChange): string {
  const title = toSingleLine(change.title, TITLE_MAX_LENGTH);
  const where =
    "file" in change
      ? `${change.file} (${change.lines}行)`
      : MISSING_TEXTS[change.missing];
  return `${change.order}番目「${title}」: ${where}`;
}

/**
 * 最後に着いた子のレビューに渡す、ほかの子の変更の場所と、親の影響の範囲と、名前の使用箇所の区切り。
 *
 * 題は人が直せ、影響の範囲はエージェントが書いたので、信頼しないデータとして渡す。
 *
 * @param combined 集めた、ほかの子の変更。最後に着いた子でなければ null。
 */
export function combinedChangesParts(
  combined: CombinedChanges | null,
): readonly UntrustedPart[] {
  if (combined === null) return [];
  const { siblings, impact, nameUses } = combined;
  return [
    { label: LABEL, text: siblings.map(changeLine).join("\n") },
    ...(impact === "" ? [] : [{ label: IMPACT_LABEL, text: impact }]),
    ...siblingNameUsesPart(nameUses),
  ];
}

/**
 * 最後に着いた子のレビューに、ほかの子の変更と合わさったときの影響を見させる行。
 *
 * @param combined 集めた、ほかの子の変更。最後に着いた子でなければ null で、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 */
export function combinedChangesLines(
  combined: CombinedChanges | null,
  nonce: string,
): readonly string[] {
  if (combined === null) return [];
  return [
    [
      // 理由: 書かないと、子ごとのレビューしかなく、合わさって初めて壊れる所と、どの子も受け持たなかった抜けを、誰も見ないため。
      // 消してよい条件: 分けた項目の、マージ後の監査が、子の間の壊れと抜けを、続けて見つけないことを確かめたとき。
      `- この変更は、大きい作業項目(親)を分けた子の1つで、レビューに着いた最後の子です。ほかの子の変更は、<${LABEL}-${nonce}> の区切りの中の、パッチのファイルにあります。まずこの変更を見て、その後に、ほかの子の変更と合わさったときに壊れる所と、どの子も受け持っていない抜けを探してください。`,
      // 理由: 書かないと、ほかの子のレビューが見た誤りを、もう一度指摘し、この子の実行が、ほかの子の変更を直そうとするため。
      // 消してよい条件: この文を外したレビューが、ほかの子だけの誤りを指摘しないことを確かめたとき。
      "  - ほかの子の変更だけで起きる誤りは、指摘にしないでください。その子のレビューが見ています。",
      "  - ほかの子の変更は、作業のフォルダに入っていることも、まだ入っていないこともあります。PR を作った後の直しは、パッチに入っていません。",
      // 理由: 書かないと、大きい変更をすべて読んで金額の上限に達し、この変更のレビューまで失うため。読まなかった子を書かせないと、全部を見たと読めるため。
      // 消してよい条件: レビューの上限を、子の変更の大きさに合わせて決めるようになったとき。
      "  - すべてを読まなくてもかまいません。この変更と同じファイル、影響の範囲に当たる所、変えた名前を使う所から読んでください。読まなかったか、渡せなかった子の変更は、後の報告に、確かめていないこととして、何番目の子かを書いてください。",
      ...(combined.impact === ""
        ? []
        : [
            `  - 親の設計が調べた、全体の影響の範囲は、<${IMPACT_LABEL}-${nonce}> の区切りの中にあります。`,
          ]),
      ...siblingNameUsesLines(combined.nameUses, nonce),
    ].join("\n"),
  ];
}
