/**
 * 人が、画面を使っている最中かを見分ける、DOM の見方。古い画面が、自分で読み込み直してよいかの材料になる(`reloadPlan`)。
 *
 * 要素は、構造の型で受ける。DOM のない環境でも、同じ判定を試せるため。
 */

/** 離席中の幕に付ける印。幕は、人の手を止める重ねものではないので、開いている重ねものに数えない。 */
export const AWAY_OVERLAY_ATTRIBUTE = "data-away-overlay";

/**
 * 開いている間だけ DOM にある、重ねて出るものを探すセレクター。
 *
 * ダイアログ、シート、ポップオーバー(どれも `dialog`)、確認、メニュー、選択欄の一覧である。
 * コマンドパレットはダイアログである。ツールチップとトーストは、人の手を止めないので含めない。
 * 離席中の幕(確認と同じ `alertdialog`)は除く。幕が出ている間も、画面の自動の読み込み直しを止めないため。
 * 幕の下に、入力中のダイアログがあれば、そのダイアログが数えられるので、これまでどおり止まる。
 * 振る舞いは、`e2e/interactions/away.e2e.ts` が、本物の DOM で確かめる。
 */
export const OVERLAY_SELECTOR = `[role="dialog"], [role="alertdialog"]:not([${AWAY_OVERLAY_ATTRIBUTE}]), [role="menu"], [role="listbox"]`;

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
 * 離席中の幕は、数えない。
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

/**
 * 文字を選んでいる最中かを決める。読んでいる文や、写そうとしている文を、読み込み直しで失わないため。
 *
 * @param selection `document.getSelection()` の結果。
 */
export function isSelecting(
  selection: { readonly isCollapsed: boolean; toString(): string } | null,
): boolean {
  return (
    selection !== null && !selection.isCollapsed && selection.toString() !== ""
  );
}

// 押したり切り替えたりする、オンとオフを持つ部品。HTML のチェックボックスとラジオ、ARIA の `checkbox`、`radio`、`switch`。
const TOGGLE_SELECTOR =
  'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]';

// サイドバーの中の部品は数えない。「自動進行」のスイッチのように、押すとすぐ保存され、画面を移っても残るため。
const SIDEBAR_SELECTOR = '[data-sidebar="sidebar"]';

/** 入力した文字を持つ欄の性質。DOM の `HTMLInputElement` と `HTMLTextAreaElement` が満たす。 */
export type TypedField = {
  readonly value: string;
  readonly isConnected: boolean;
};

/** オンとオフを持つ部品の性質。DOM の `Element` が満たす。ネイティブの部品は `checked` を、ARIA の部品は `aria-checked` を持つ。 */
export type ToggleControl = {
  readonly isConnected: boolean;
  readonly checked?: unknown;
  getAttribute(name: string): string | null;
};

function toggleState(control: ToggleControl): string {
  return typeof control.checked === "boolean"
    ? String(control.checked)
    : (control.getAttribute("aria-checked") ?? "");
}

/**
 * 文書にある、オンとオフを持つ部品を集める。サイドバーの中のものは除く。
 *
 * @param root 文書。
 */
export function toggleControls<
  T extends ToggleControl & { closest(selectors: string): unknown },
>(root: { querySelectorAll(selectors: string): Iterable<T> }): T[] {
  return [...root.querySelectorAll(TOGGLE_SELECTOR)].filter(
    (control) => control.closest(SIDEBAR_SELECTOR) === null,
  );
}

/**
 * 人が変えた入力を覚え、保存していない変更が残っているかを答える。
 *
 * 画面の欄には、保存していない変更を知る共通の仕組みがない。そのため、次の2つを、保存していない変更とみなす。
 * 文字を入れる欄は、人が文字を打ち、画面に残り、中身が空でないもの。
 * オンとオフを持つ部品は、人が最初に触る前の状態(`registerToggles`)と、今の状態が違い、画面に残っているもの。
 * 保存に成功しても、欄や部品が残り、状態が違えば、数え続ける。すぐ保存される設定のスイッチも、その画面を離れるまで数える。
 * 数えすぎる側に倒れるので、自動の読み込み直しが遅れることはあっても、入力や選択が消えることはない。
 * ダイアログの中のものは、閉じると DOM から外れるので、数えなくなる。
 * 覚えたものは、DOM から外れたら、覚え直すたびと見直すたびに捨てる。長く開いたタブに、古い要素を溜めないため。
 *
 * @returns `noteTyped` は、人が文字を打った欄を覚える。
 *   `registerToggles` は、まだ覚えていない部品の今の状態を、触る前の状態として覚える。人が触る直前(ポインターを押す、フォーカスが入る)に呼ぶ。
 *   `hasUnsavedChanges` は、保存していない変更が残っているか。
 */
export function createChangedControlTracker() {
  const typed = new Set<TypedField>();
  const toggles = new Map<ToggleControl, string>();

  const prune = () => {
    for (const field of typed) {
      if (!field.isConnected || field.value === "") typed.delete(field);
    }
    for (const control of toggles.keys()) {
      if (!control.isConnected) toggles.delete(control);
    }
  };

  return {
    noteTyped: (field: TypedField) => {
      typed.add(field);
      prune();
    },
    registerToggles: (controls: Iterable<ToggleControl>) => {
      for (const control of controls) {
        if (!toggles.has(control)) toggles.set(control, toggleState(control));
      }
      prune();
    },
    hasUnsavedChanges: () => {
      prune();
      if (typed.size > 0) return true;
      for (const [control, first] of toggles) {
        if (toggleState(control) !== first) return true;
      }
      return false;
    },
  };
}
