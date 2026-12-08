import type { ApprovalList } from "@/client/lib/approval-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { code, plain, type TextPart } from "@/client/lib/text-parts";

/** 見せた後に、試みか版が替わっていたときの、エラーのトーストの文。 */
export const APPROVAL_STALE_MESSAGE =
  "設定の案の状態が変わりました。もう一度確かめてください。";

/** 承認の操作が失敗した理由。 */
export type ApprovalFailureReason =
  "stale" | "not_found" | "invalid" | "network" | "server";

/**
 * 承認の操作に失敗したときの、エラーの文。
 *
 * `not_found` の文だけは、承認する相手(リポジトリか作業項目)ごとに違うので、呼び出し側が渡す。
 *
 * @param reason 失敗の理由。
 * @param notFound 承認する相手がなくなっていたときの文。
 * @returns 日本語の文。
 */
export function approvalFailureMessage(
  reason: ApprovalFailureReason,
  notFound: string,
): string {
  switch (reason) {
    case "stale":
      return APPROVAL_STALE_MESSAGE;
    case "not_found":
      return notFound;
    case "invalid":
      return "送った値を、サーバーが受け付けませんでした。もう一度お試しください。";
    case "network":
    case "server":
      return connectionFailureMessage(reason);
  }
}

/** 確かめのダイアログの、見出しの下の、承認が通った後のことを伝える1行。初期設定の項目の承認が足す。 */
export const APPROVAL_PUBLISH_NOTE = "通ると、push して PR を作ります。";

/** 確かめのダイアログの、`CLAUDE.md` を足すスイッチの名前。 */
export const CLAUDE_MD_SWITCH_LABEL: readonly TextPart[] = [
  code("CLAUDE.md"),
  plain(" も足す"),
];

/** 確かめのダイアログの、`CLAUDE.md` を足すスイッチの下の補足。中身は、ダイアログでは直せない。 */
export const CLAUDE_MD_SWITCH_NOTE = "中身は、PR のブランチで直せます";

/** 確かめのダイアログの見出し。 */
export const APPROVAL_TITLE = "この設定のコマンドを流して確かめますか？";

/** 確かめのダイアログの、見出しの下の注意の1行。 */
export const APPROVAL_NOTE: readonly TextPart[] = [
  code("setup"),
  plain(" と "),
  code("checks"),
  plain(" は、この Mac の上で、あなたのユーザーとして動きます。"),
];

/** 確かめのダイアログの、承認を送るボタンの文。 */
export const APPROVAL_SUBMIT_TEXT = "流して確かめる";

/** 確かめのダイアログの、並びに行を足すボタンの文。 */
export const APPROVAL_ADD_TEXTS = {
  setup: "コマンドを足す",
  checks: "検証を足す",
  protectedPaths: "パスを足す",
} as const satisfies Record<ApprovalList, string>;

// 名前の後に続く助詞の前に、空白を置くか。英数字の名前と日本語の間に、空白を1つ置く書き方に揃える。
function joinParticle(subject: string, rest: string): string {
  return /[\x21-\x7E]$/.test(subject)
    ? `${subject} ${rest}`
    : `${subject}${rest}`;
}

/**
 * 確かめのダイアログの、並びの1行の欄と「消す」の読み上げの名前。行の位置を含め、行が何本並んでも見分けられるようにする。
 *
 * 並びの名前は含めない。並びの見出しが、読み上げで節のまとまりの名前になるため。
 * 名詞(コマンド、検証、パス)が並びごとに違うので、並びの名前がなくても、ダイアログの中で名前は重ならない。
 * 検証は、名前が書いてあれば、コマンドの欄と「消す」の名前にも含める。
 *
 * @param list 並びの名前。
 * @param index 行の位置(0 から)。
 * @param name 検証の名前の欄の文字。ほかの並びでは使わない。
 * @returns `field` はコマンドかパスの欄の名前、`name` は検証の名前の欄の名前(検証だけ)、`remove` は「消す」の名前。
 */
export function approvalRowLabels(
  list: ApprovalList,
  index: number,
  name: string,
): { readonly field: string; readonly name?: string; readonly remove: string } {
  const position = `${index + 1} 番目`;
  if (list !== "checks") {
    const field =
      list === "setup" ? `${position}のコマンド` : `${position}のパス`;
    return { field, remove: `${field}を消す` };
  }
  const check =
    name.trim() === "" ? `${position}の検証` : `${position}の検証 ${name}`;
  return {
    field: joinParticle(check, "のコマンド"),
    name: `${position}の検証の名前`,
    remove: joinParticle(check, "を消す"),
  };
}
