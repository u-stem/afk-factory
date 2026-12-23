import { isComposing } from "@/client/lib/keyboard";

/**
 * そのキーで、アシスタントの枠を閉じるかを決める。
 *
 * Esc だけである。日本語入力の変換の取り消しの Esc と、ほかの部品(ツールチップなど)が使った Esc では、閉じない。
 *
 * @param event 枠とそのボタンが受けたキーイベントの項目。
 */
export function isDismissKey(event: {
  readonly key: string;
  readonly defaultPrevented: boolean;
  readonly nativeEvent: Pick<KeyboardEvent, "isComposing" | "keyCode">;
}): boolean {
  return (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !isComposing(event.nativeEvent)
  );
}

/**
 * そのキーで、入力欄の質問を送るかを決める。
 *
 * Enter で送る。Shift + Enter は改行で、日本語入力の変換を確定する Enter では送らない。
 *
 * @param event 入力欄のキーイベントの項目。
 */
export function isSendKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly nativeEvent: Pick<KeyboardEvent, "isComposing" | "keyCode">;
}): boolean {
  return (
    event.key === "Enter" && !event.shiftKey && !isComposing(event.nativeEvent)
  );
}
