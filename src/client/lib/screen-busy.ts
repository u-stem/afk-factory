/**
 * 人が、画面を使っている最中かを見分ける、DOM の見方。古い画面が、自分で読み込み直してよいかの材料になる(`reloadPlan`)。
 *
 * 要素は、構造の型で受ける。DOM のない環境でも、同じ判定を試せるため。
 */

// 開いている間だけ DOM にある、重ねて出るもの。ダイアログ、シート、ポップオーバー(どれも `dialog`)、確認、メニュー、選択欄の一覧。
// コマンドパレットはダイアログである。ツールチップとトーストは、人の手を止めないので含めない。
const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

// 文字を入れない種類の input。フォーカスがあっても、人は文字を打っていない。
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** 文字を入れる欄かを決めるのに使う、要素の性質。DOM の `HTMLElement` が満たす。 */
export type TextEntryCandidate = {
  readonly tagName: string;
  readonly type?: unknown;
  readonly isContentEditable?: boolean;
};

/**
 * その要素が、文字を入れる欄かを決める。フォーカスが、入力の途中を意味するかを知るために使う。
 *
 * 文字を入れるのは、`textarea` と、文字を入れる種類の `input` と、`contenteditable` の要素。
 * チェックボックス、ラジオ、ボタンの種類の `input` は、フォーカスがあっても、文字を打っていないので含めない。
 *
 * @param element 調べる要素。今フォーカスのある要素。
 */
export function isTextEntry(element: TextEntryCandidate | null): boolean {
  if (element === null) return false;
  if (element.isContentEditable === true) return true;
  if (element.tagName === "TEXTAREA") return true;
  if (element.tagName !== "INPUT") return false;
  return !(
    typeof element.type === "string" && NON_TEXT_INPUT_TYPES.has(element.type)
  );
}

/**
 * ダイアログ、シート、ポップオーバー、選択欄の一覧、メニュー、コマンドパレットのどれかが開いているかを決める。
 *
 * 閉じる動きの途中のものも、開いているとみなす。DOM から外れるまで、人が触っている途中かもしれないため。
 *
 * @param root 文書。
 */
export function overlayOpen(root: {
  querySelector(selectors: string): unknown;
}): boolean {
  return root.querySelector(OVERLAY_SELECTOR) !== null;
}

/** 入力した文字を持つ欄の性質。DOM の `HTMLInputElement` と `HTMLTextAreaElement` が満たす。 */
export type TypedField = {
  readonly value: string;
  readonly isConnected: boolean;
};

/**
 * 人が文字を打った欄を覚え、保存していない文字が残っているかを答える。
 *
 * 画面の欄には、保存していない文字を知る共通の仕組みがない。
 * そのため、人が文字を打った欄で、画面に残り、中身が空でないものを、保存していない文字とみなす。
 * 保存に成功しても、欄が画面に残り、文字が残っていれば、保存していない文字として数える。
 * 数えすぎる側に倒れるので、自動の読み込み直しが遅れることはあっても、入力が消えることはない。
 * ダイアログの欄は、閉じると DOM から外れるので、数えなくなる。
 *
 * @returns `noteTyped` は、人が文字を打った欄を覚える。`hasUnsavedText` は、数える欄が残っているか。
 */
export function createTypedFieldTracker() {
  const typed = new Set<TypedField>();
  return {
    noteTyped: (field: TypedField) => {
      typed.add(field);
    },
    hasUnsavedText: () => {
      for (const field of typed) {
        if (!field.isConnected || field.value === "") typed.delete(field);
      }
      return typed.size > 0;
    },
  };
}
