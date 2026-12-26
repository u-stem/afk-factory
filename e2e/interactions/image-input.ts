/**
 * 追加のダイアログに画像を渡す、操作のテストの道具。
 *
 * 貼り付けと、落とすことは、OS のクリップボードとファイルの管理の画面を使えないので、ブラウザが受けるのと同じイベントを送る。
 */

import type { Locator, Page } from "@playwright/test";

/** テストが付けるファイル。 */
export type TestFile = {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
};

// 1×1 の、透明な PNG。
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/**
 * 付けられる PNG を作る。
 *
 * @param name ファイルの名前。
 */
export function pngFile(name: string): TestFile {
  return {
    name,
    mimeType: "image/png",
    buffer: Buffer.from(PNG_BASE64, "base64"),
  };
}

/**
 * 「画像を付ける」から、ファイルを選ぶ。
 *
 * @param page ダイアログを開いているページ。
 * @param files 選ぶファイル。
 */
export async function chooseFiles(
  page: Page,
  files: readonly TestFile[],
): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "画像を付ける" }).press("Enter");
  await (await chooser).setFiles([...files]);
}

/**
 * ファイルと文を、要素に貼り付けるか、落とす。
 *
 * @param target イベントを受ける要素。
 * @param type `paste` は貼り付け、`drop` は落とすこと。
 * @param files 渡すファイル。
 * @param text 一緒に渡す文。
 * @returns 画面が受けて、ブラウザの既定の動きを止めたか。
 */
export function sendFiles(
  target: Locator,
  type: "paste" | "drop",
  files: readonly TestFile[],
  text = "",
): Promise<boolean> {
  return target.evaluate(
    (element, sent) => {
      const data = new DataTransfer();
      for (const { name, mimeType, base64 } of sent.files) {
        const bytes = Uint8Array.from(atob(base64), (letter) =>
          letter.charCodeAt(0),
        );
        data.items.add(new File([bytes], name, { type: mimeType }));
      }
      if (sent.text !== "") data.setData("text/plain", sent.text);
      const options = { bubbles: true, cancelable: true };
      const event =
        sent.type === "paste"
          ? new ClipboardEvent("paste", { ...options, clipboardData: data })
          : new DragEvent("drop", { ...options, dataTransfer: data });
      return !element.dispatchEvent(event);
    },
    {
      type,
      text,
      files: files.map(({ name, mimeType, buffer }) => ({
        name,
        mimeType,
        base64: buffer.toString("base64"),
      })),
    },
  );
}
