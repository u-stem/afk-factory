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
const CRITERIA_LABEL = "parent-criteria";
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
 * 最後に着いたサブタスクのレビューに渡す、ほかのサブタスクの変更の場所と、親の影響の範囲と、名前の使用箇所の区切り。
 *
 * 題は人が直せ、影響の範囲はエージェントが書いたので、信頼しないデータとして渡す。
 *
 * @param combined 集めた、ほかのサブタスクの変更。最後に着いたサブタスクでなければ null。
 * @returns 頼みに足す区切り。最後に着いたサブタスクでなければ空。
 */
export function combinedChangesParts(
  combined: CombinedChanges | null,
): readonly UntrustedPart[] {
  if (combined === null) return [];
  const { siblings, criteria, impact, nameUses } = combined;
  return [
    { label: LABEL, text: siblings.map(changeLine).join("\n") },
    ...(criteria.length === 0
      ? []
      : [
          {
            label: CRITERIA_LABEL,
            text: criteria
              .map(({ text, order }) => `${order}番目のサブタスク: ${text}`)
              .join("\n"),
          },
        ]),
    ...(impact === "" ? [] : [{ label: IMPACT_LABEL, text: impact }]),
    ...siblingNameUsesPart(nameUses),
  ];
}

/**
 * 最後に着いたサブタスクのレビューに、ほかのサブタスクの変更と合わさったときの影響を見させる行。
 *
 * @param combined 集めた、ほかのサブタスクの変更。最後に着いたサブタスクでなければ null で、何も足さない。
 * @param nonce 区切りの名前に付けた値。
 * @returns 頼みに足す行。最後に着いたサブタスクでなければ空。
 */
export function combinedChangesLines(
  combined: CombinedChanges | null,
  nonce: string,
): readonly string[] {
  if (combined === null) return [];
  return [
    [
      // 理由: 書かないと、サブタスクごとのレビューしかなく、合わさって初めて壊れる所と、どのサブタスクも受け持たなかった抜けを、誰も見ないため。
      // 消してよい条件: 分けたタスクの、マージ後の監査が、サブタスクの間の壊れと抜けを、続けて見つけないことを確かめたとき。
      `- この変更は、大きいタスク(親)を分けたサブタスクの1つで、レビューに着いた最後のサブタスクです。ほかのサブタスクの変更は、<${LABEL}-${nonce}> の区切りの中の、パッチのファイルにあります。まずこの変更を見て、その後に、ほかのサブタスクの変更と合わさったときに壊れる所と、どのサブタスクも受け持っていない抜けを探してください。`,
      // 理由: 書かないと、ほかのサブタスクのレビューが見た誤りを、もう一度指摘し、このサブタスクの実行が、ほかのサブタスクの変更を直そうとするため。
      // 消してよい条件: この文を外したレビューが、ほかのサブタスクだけの誤りを指摘しないことを確かめたとき。
      "  - ほかのサブタスクの変更だけで起きる誤りは、指摘にしないでください。そのサブタスクのレビューが見ています。",
      "  - ほかのサブタスクの変更は、作業のフォルダに入っていることも、まだ入っていないこともあります。PR を作った後の直しは、パッチに入っていません。",
      // 理由: 書かないと、大きい変更をすべて読んで金額の上限に達し、この変更のレビューまで失うため。読まなかったサブタスクを書かせないと、全部を見たと読めるため。
      // 消してよい条件: レビューの上限を、サブタスクの変更の大きさに合わせて決めるようになったとき。
      "  - すべてを読まなくてもかまいません。この変更と同じファイル、影響の範囲に当たる所、変えた名前を使う所から読んでください。読まなかったか、渡せなかったサブタスクの変更は、後の報告に、確かめていないこととして、何番目のサブタスクかを書いてください。",
      // 理由: 書かないと、作業のフォルダにない変更に関わる指摘を、直す段が、起きないものとして見送るため。直す段には、ほかのサブタスクのパッチを渡さない。
      // 消してよい条件: 直す段にも、ほかのサブタスクのパッチを渡すようになったとき。
      "  - ほかのサブタスクの変更に関わる指摘には、どのサブタスクの、どのファイルの、どの変更と合わないかと、どう合わせるかを、本文だけで分かるように書いてください。直すエージェントは、パッチを読めません。",
      // 理由: 書かないと、公開されていない親の文が、指摘の題と理由を通して、公開の PR の本文に載ることがあるため。
      // 消してよい条件: PR 前のレビューの指摘を、PR の本文に載せるのをやめたとき。
      "  - ほかのサブタスクの題、親の受け入れ条件、影響の範囲の文は公開されていないので、報告にそのまま写さず、短く言い換えてください。",
      ...(combined.criteria.length === 0
        ? []
        : [
            `  - 親の受け入れ条件のすべてと、受け持つサブタスクは、<${CRITERIA_LABEL}-${nonce}> の区切りの中にあります。抜けを探すために使ってください。中止したサブタスクとごみ箱にあるサブタスクの分は、人がしないと決めたので、抜けにしないでください。`,
          ]),
      ...(combined.impact === ""
        ? []
        : [
            `  - 親の設計が調べた、全体の影響の範囲は、<${IMPACT_LABEL}-${nonce}> の区切りの中にあります。`,
          ]),
      ...siblingNameUsesLines(combined.nameUses, nonce),
    ].join("\n"),
  ];
}
