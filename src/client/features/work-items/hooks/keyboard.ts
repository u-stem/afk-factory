import { MAX_CRITERIA_ROWS } from "@/client/features/work-items/hooks/add-form";
import { matchesShortcut, type ShortcutEvent } from "@/client/lib/shortcut";

/** 判定に使うキーイベントの項目。`KeyboardEvent` と React のキーイベントの共通の一部。 */
export type KeyEvent = ShortcutEvent &
  Pick<KeyboardEvent, "isComposing" | "keyCode">;

// IME が処理中のキーに、ブラウザが付ける keyCode。
const IME_PROCESS_KEY_CODE = 229;

/**
 * 日本語入力などの変換中のキーかを判定する。
 *
 * Safari は、変換を確定した直後の keydown で `isComposing` を false にするので、`keyCode` も見る。
 *
 * @param event キーイベント。
 */
export function isComposing(
  event: Pick<KeyboardEvent, "isComposing" | "keyCode">,
): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}

function hasModifier(event: KeyEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * 修飾キーなしの、変換中でない Enter かを判定する。
 *
 * @param event キーイベント。
 */
export function isPlainEnter(event: KeyEvent): boolean {
  return event.key === "Enter" && !hasModifier(event) && !isComposing(event);
}

/** 受け入れ条件の欄のキーで行う操作。 */
export type CriterionKeyAction = "insert" | "remove" | "none";

/**
 * 受け入れ条件の欄のキーで、行を足すか消すかを決める。
 *
 * - Enter: 行が空でなく、上限に達していなければ、下に行を足す
 * - Backspace: 行が空で、ほかに行があれば、その行を消す
 * - 変換中のキーでは、何もしない
 *
 * @param event キーイベント。
 * @param row 今の行の文字と、全体の行の数。
 * @returns 行う操作。
 */
export function criterionKeyAction(
  event: KeyEvent,
  row: { readonly text: string; readonly rowCount: number },
): CriterionKeyAction {
  if (isPlainEnter(event)) {
    return row.text.trim() !== "" && row.rowCount < MAX_CRITERIA_ROWS
      ? "insert"
      : "none";
  }
  if (
    event.key === "Backspace" &&
    !hasModifier(event) &&
    !isComposing(event) &&
    row.text === "" &&
    row.rowCount > 1
  ) {
    return "remove";
  }
  return "none";
}

/**
 * 保存のショートカット(Apple の機器では ⌘ + Enter、それ以外では Ctrl + Enter)かを判定する。
 *
 * @param event キーイベント。
 * @param apple Apple の機器なら true。
 * @param paletteOpen コマンドパレットが開いていれば true。そのときは受けない。
 */
export function isSaveShortcut(
  event: KeyEvent,
  apple: boolean,
  paletteOpen: boolean,
): boolean {
  return (
    !paletteOpen &&
    !isComposing(event) &&
    matchesShortcut(event, "Enter", apple)
  );
}
