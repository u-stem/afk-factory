/**
 * 利用者が渡す入力(ファイルと標準入力)を、大きさの上限つきで読む。
 *
 * 上限を超えるものは、全体を読む前に止める。サーバーの本文の上限(`MAX_REQUEST_BODY_BYTES`)を超える説明を、
 * メモリに載せたうえで、サーバーに断られるのを避けるため。
 */

/** 読んだ結果。 */
export type TextRead =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "too_large" };

/** ファイルを読んだ結果。通常のファイルでないもの(フォルダ、パイプ、デバイス)と、読めないものは、読まずに断る。 */
export type FileRead =
  TextRead | { readonly kind: "not_file" } | { readonly kind: "unreadable" };

/**
 * ファイルを文字列として読む。通常のファイルだけを読み、上限を超えたら止める。
 *
 * @param path ファイルのパス。相対パスは、呼んだ場所から読む。
 * @param maxBytes 読んでよい最大のバイト数。
 * @param options `keepBom` を真にすると、先頭の BOM(U+FEFF)を外さずに残す。既定は外す。
 *   エディタで開いた説明を、最初に出した文字列と、そのまま比べるときに使う。
 */
export async function readFileLimited(
  path: string,
  maxBytes: number,
  options: { readonly keepBom?: boolean } = {},
): Promise<FileRead> {
  const file = Bun.file(path);
  try {
    // フォルダやパイプは、読むと失敗するか、終わらない。読む前に断る。
    if (!(await file.stat()).isFile()) return { kind: "not_file" };
    // 上限より 1 バイト多く読めたら、超えている。調べた後に伸びたファイルも、ここで止まる。
    const bytes = await file.slice(0, maxBytes + 1).bytes();
    return bytes.length > maxBytes
      ? { kind: "too_large" }
      : {
          kind: "ok",
          text: new TextDecoder("utf-8", {
            ignoreBOM: options.keepBom === true,
          }).decode(bytes),
        };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * 流れてくる入力(標準入力)を、最後まで文字列として読む。上限を超えたら、残りを読まずに止める。
 *
 * @param stream 読む流れ。
 * @param maxBytes 読んでよい最大のバイト数。
 */
export async function readStreamLimited(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<TextRead> {
  const reader = stream.getReader();
  // 文字の途中で切れたチャンクをつなぐため、続きがあることを伝えながら読む。
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      return { kind: "too_large" };
    }
    text += decoder.decode(value, { stream: true });
  }
  return { kind: "ok", text: text + decoder.decode() };
}
