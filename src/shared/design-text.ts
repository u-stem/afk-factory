import type { Run } from "@/shared/api-types";

/** 実行の設計。API の実行の `design` である。 */
export type DesignView = NonNullable<Run["design"]>;

/** 設計の名前。画面の実行の回の行と、`afkctl show` の節が、同じ言葉を使う。 */
export const DESIGN_LABEL = "設計";

/** 設計の節の見出し。画面の開いた中身と、`afkctl show` が、同じ言葉を使う。 */
export const DESIGN_SECTION_LABELS = {
  summary: "要約",
  approach: "方針",
  files: "変える見込みのファイル",
  openQuestions: "決まっていない点",
} as const;

/** 設計の確認を待つ一時停止の項目に、`afkctl show` が添える1行。承認は、画面だけでする。 */
export const DESIGN_APPROVAL_HINT =
  "承認は、画面の「この設計で進める」で行います";

/** 決まっていない点がある設計の、「この設計で進める」に添える1行。承認が、設計の勧めを受け入れることになる。 */
export const DESIGN_APPROVAL_EFFECT =
  "承認すると設計が勧める選択肢で進めます。";

/** 設計の確認を待つ回の、画面の節の見出し。 */
export const DESIGN_REVIEW_HEADING = "設計の確認";

/** 設計を承認する、画面のボタンの文字。 */
export const DESIGN_APPROVE_LABEL = "この設計で進める";

/** 設計のやり直しの、画面の操作と、ダイアログの題。 */
export const DESIGN_REDO_LABEL = "設計をやり直す";

/**
 * 設計のやり直しで、人が注文を書く欄の名前。注文を出す回の見出しも、同じ言葉を使う。
 * 人が、設計の直してほしい点を書くので、この名前にする。
 */
export const DESIGN_REDO_NOTE_LABEL = "直してほしい点";

/** 設計のやり直しで足された回の見出しに添える、短い印。 */
export const DESIGN_REDO_MARK = "設計の書き直し";

/** 設計のやり直しのダイアログの説明。注文に沿って、新しい設計を書き直し、承認を待つことを伝える。 */
export const DESIGN_REDO_DESCRIPTION =
  "直してほしい点を書くと、その点を踏まえて設計を書き直します。書き直した設計も、承認するまで実装には進みません。";

/** 設計のやり直しの、送信のボタンの文字と、送っている間の文字。 */
export const DESIGN_REDO_SUBMIT_LABEL = "やり直す";
export const DESIGN_REDO_PENDING_TEXT = "やり直し中";

/** 設計の文を出せないときの、1行。端末でない出力では、エージェントが書いた文を出さない。 */
export function designWithheldText(number: number): string {
  return `設計は端末でないため出していません。端末で afkctl show ${number} を開いて読んでください`;
}

/**
 * 設計を、名前を付けた1行にする。
 *
 * 言うのは、ファクトリーが数えた件数だけである。要約と方針と、ファイルの名前は、エージェントが書いた文なので、ここに入れない。
 * ファイルも、決まっていない点もなければ、設計を記録したことだけを言う。
 *
 * @param design 設計の、ファイルと決まっていない点。
 */
export function designLine(
  design: Pick<DesignView, "files" | "openQuestions">,
): string {
  const parts = [
    ...(design.files.length === 0
      ? []
      : [`ファイル ${design.files.length} 件`]),
    ...(design.openQuestions.length === 0
      ? []
      : [`決まっていない点 ${design.openQuestions.length} 件`]),
  ];
  return `${DESIGN_LABEL}: ${parts.length === 0 ? "記録あり" : parts.join("、")}`;
}
