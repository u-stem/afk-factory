import type { Run } from "@/shared/api-types";

/** 実行の要件。API の実行の `requirements` である。 */
export type RequirementsView = NonNullable<Run["requirements"]>;

/** 実行の設計。API の実行の `design` である。 */
export type DesignView = NonNullable<Run["design"]>;

/**
 * 確認の対象の文書。実装の前に、エージェントが書き、人が確かめて承認する。
 *
 * サーバーの `GateDocument`(src/server/domain/gate-document.ts)と同じ名前である。層の向きで import できないので、同じ値かを、テストで確かめる。
 */
export type GateDocument = "requirements" | "design";

/** 確認の対象の文書の名前の並び。サーバーの `GATE_DOCUMENT_NAMES` と同じ値で、テストが確かめる。 */
export const GATE_DOCUMENT_NAMES = [
  "requirements",
  "design",
] as const satisfies readonly GateDocument[];

/**
 * 文書ごとの処理から、文書に合うものを選んで呼ぶ。
 *
 * サーバーの `byDocument`(src/server/domain/gate-document.ts)と同じ形である。
 * 全部の文書の分を書かないと、型が通らない。文書が増えると、呼び出しの型が通らなくなり、見直せる。
 * 増えた文書が、別の文書の処理へ黙って落ちないため。
 *
 * @param document 文書の名前。
 * @param cases 文書ごとの処理。
 * @returns 選んだ処理の結果。
 */
export function byDocument<Requirements, Design>(
  document: GateDocument,
  cases: {
    readonly requirements: () => Requirements;
    readonly design: () => Design;
  },
): Requirements | Design {
  return cases[document]();
}

/**
 * 文書ごとの言葉。画面の実行の回の行と、`afkctl show` の節が、同じ言葉を使う。
 *
 * - `label`: 文書の名前。実行の回の行と、`afkctl show` の節の見出し
 * - `heading`: 確認を待つ回の、画面の節の見出し
 * - `approveLabel`: 承認する、画面のボタンの文字
 * - `approvalHint`: 確認を待つ項目に、`afkctl show` が添える1行。承認は、画面だけでする
 * - `approvalEffect`: 決まっていない点がある文書の、承認のボタンに添える1行。承認が、文書の勧めを受け入れることになる
 * - `redoLabel`: やり直しの、画面の操作と、ダイアログの題
 * - `redoMark`: やり直しで足された回の見出しに添える、短い印
 * - `redoneLabel`: やり直しを頼んで終えた回の、結果の呼び名
 * - `redoDescription`: やり直しのダイアログの説明。注文に沿って書き直し、承認を待つことを伝える
 * - `waitingText`: 確認を待つ一時停止の文
 * - `redoWaitingText`: やり直しの新しい実行が、始まるのを待つ一時停止の文
 * - `staleMessage`: 見せた文書が、読み直した文書と違うときの、エラーのトーストの文
 * - `redoStale`、`redoWorktreeMissing`、`redoUnaffordable`: やり直しのダイアログに出すエラーの文
 * - `limitText`: 文書の段階で上限に達した実行の、失敗の理由の文
 * - `noDocumentText`: 文書が書かれなかった実行の、失敗の理由の文
 */
export const GATE_DOCUMENT_TEXTS = {
  requirements: {
    label: "要件",
    heading: "要件の確認",
    approveLabel: "この要件で進める",
    approvalHint: "承認は、画面の「この要件で進める」で行います",
    approvalEffect: "承認すると、勧めのある点はその選択肢で進めます。",
    redoLabel: "要件をやり直す",
    redoMark: "要件の書き直し",
    redoneLabel: "要件をやり直し",
    redoDescription:
      "直してほしい点を書くと、その点を踏まえて要件を書き直します。書き直した要件も、承認するまで実装には進みません。",
    waitingText: "要件の確認を待っています",
    redoWaitingText: "要件の書き直しを待っています",
    staleMessage: "要件が新しくなりました。もう一度確かめてください。",
    redoStale: "この要件はもうやり直せません。画面を読み直しました。",
    redoWorktreeMissing:
      "作業のフォルダが見つからないため、要件を書き直せません。中止してやり直してください。",
    redoUnaffordable:
      "設定の金額か時間の上限が低く、要件を書き直せません。この要件で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
    limitText: {
      budget_exceeded: "要件の段階で、金額の上限に達しました",
      time_exceeded: "要件の段階で、時間の上限に達しました",
    },
    noDocumentText: "要件をエージェントが書きませんでした",
  },
  design: {
    label: "設計",
    heading: "設計の確認",
    approveLabel: "この設計で進める",
    approvalHint: "承認は、画面の「この設計で進める」で行います",
    approvalEffect: "承認すると、勧めのある点はその選択肢で進めます。",
    redoLabel: "設計をやり直す",
    redoMark: "設計の書き直し",
    redoneLabel: "設計をやり直し",
    redoDescription:
      "直してほしい点を書くと、その点を踏まえて設計を書き直します。書き直した設計も、承認するまで実装には進みません。",
    waitingText: "設計の確認を待っています",
    redoWaitingText: "設計の書き直しを待っています",
    staleMessage: "設計が新しくなりました。もう一度確かめてください。",
    redoStale: "この設計はもうやり直せません。画面を読み直しました。",
    redoWorktreeMissing:
      "作業のフォルダが見つからないため、設計を書き直せません。中止してやり直してください。",
    redoUnaffordable:
      "設定の金額か時間の上限が低く、設計を書き直せません。この設計で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
    limitText: {
      budget_exceeded: "設計の段階で、金額の上限に達しました",
      time_exceeded: "設計の段階で、時間の上限に達しました",
    },
    noDocumentText: "設計をエージェントが書きませんでした",
  },
} as const satisfies Record<GateDocument, Record<string, unknown>>;

/**
 * 文書のやり直しで、人が注文を書く欄の名前。注文を出す回の見出しも、同じ言葉を使う。
 * 人が、文書の直してほしい点を書くので、この名前にする。要件と設計で同じである。
 */
export const GATE_REDO_NOTE_LABEL = "直してほしい点";

/** やり直しの、送信のボタンの文字と、送っている間の文字。要件と設計で同じである。 */
export const GATE_REDO_SUBMIT_LABEL = "やり直す";
export const GATE_REDO_PENDING_TEXT = "やり直し中";

/**
 * 設計の確認から、要件をやり直す操作の言葉。
 *
 * 要件を書き直すと、承認した後に、設計も書き直す。直す前の設計は、使わない。
 * - `label`: 「設計の確認」の節の、操作の文字。ダイアログの題は、要件のやり直しの名前(`GATE_DOCUMENT_TEXTS.requirements.redoLabel`)を使う
 * - `description`: ダイアログの説明。設計も書き直すことを伝える
 * - `stale`、`worktreeMissing`: 要件が今と違うときと、作業のフォルダがないときの、エラーの文。設計を見ているので、要件の文書の文とは分ける
 * - `unaffordable`: 設定の金額か時間の上限が、要件と設計を書き直すのに足りないときの、エラーの文
 */
export const REDO_FROM_REQUIREMENTS_TEXTS = {
  label: "要件からやり直す",
  description:
    "直してほしい点を書くと、その点を踏まえて要件を書き直します。要件を承認した後に、設計も書き直します。設計に添えた前の注文は引き継がないので、今も大事な点は、ここにも書いてください。",
  stale: "要件からのやり直しは、もうできません。画面を読み直しました。",
  worktreeMissing:
    "作業のフォルダが見つからないため、要件と設計を書き直せません。中止してやり直してください。",
  unaffordable:
    "設定の金額か時間の上限が低く、要件と設計を書き直せません。この設計で進めるか、上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
} as const;

/** 要件の節の見出し。画面の開いた中身と、`afkctl show` が、同じ言葉を使う。 */
export const REQUIREMENTS_SECTION_LABELS = {
  summary: "要約",
  acceptanceCriteria: "受け入れ条件",
  outOfScope: "対象外",
  openQuestions: "決まっていない点",
} as const;

/** 設計の節の見出し。画面の開いた中身と、`afkctl show` が、同じ言葉を使う。 */
export const DESIGN_SECTION_LABELS = {
  summary: "要約",
  approach: "方針",
  files: "変える見込みのファイル",
  openQuestions: "決まっていない点",
} as const;

/**
 * 文書の文を出せないときの、1行。端末でない出力では、エージェントが書いた文を出さない。
 *
 * @param document 文書の名前。
 * @param number 作業項目の番号。
 */
export function gateWithheldText(
  document: GateDocument,
  number: number,
): string {
  return `${GATE_DOCUMENT_TEXTS[document].label}は端末でないため出していません。端末で afkctl show ${number} を開いて読んでください`;
}

/**
 * 要件を、名前を付けた1行にする。
 *
 * 言うのは、ファクトリーが数えた件数だけである。要約と受け入れ条件と対象外は、エージェントが書いた文なので、ここに入れない。
 * 決まっていない点がなければ、受け入れ条件の件数だけを言う。
 *
 * @param requirements 要件の、受け入れ条件と決まっていない点。
 */
export function requirementsLine(
  requirements: Pick<RequirementsView, "acceptanceCriteria" | "openQuestions">,
): string {
  const parts = [
    `受け入れ条件${requirements.acceptanceCriteria.length}件`,
    ...(requirements.openQuestions.length === 0
      ? []
      : [`決まっていない点${requirements.openQuestions.length}件`]),
  ];
  return `${GATE_DOCUMENT_TEXTS.requirements.label}: ${parts.join("、")}`;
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
    ...(design.files.length === 0 ? [] : [`ファイル${design.files.length}件`]),
    ...(design.openQuestions.length === 0
      ? []
      : [`決まっていない点${design.openQuestions.length}件`]),
  ];
  return `${GATE_DOCUMENT_TEXTS.design.label}: ${parts.length === 0 ? "記録あり" : parts.join("、")}`;
}
