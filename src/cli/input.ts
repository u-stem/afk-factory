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
    // 上限より1バイト多く読めたら、超えている。調べた後に伸びたファイルも、ここで止まる。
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

/** `createLineReader` が作る、1行ずつ読む口。 */
export type LineReader = {
  /** 次の1行を読む。入力が閉じていて、残りがなければ undefined。 */
  readonly read: () => Promise<string | undefined>;
  /**
   * 流れを手放す。読んでいなければ、何もしない(流れを開かない)。
   *
   * 開いたままの標準入力は、プロセスを終わらせない。読む口を作った側が、終わりに1度だけ呼ぶ。
   */
  readonly close: () => Promise<void>;
};

/**
 * 流れてくる入力(標準入力)から、1行ずつ読む口を作る。
 *
 * 流れは、最初に読むときに開く。読まないコマンドは、標準入力に触れない。
 * 改行は、行に含めない。行末の CR も外す。
 * 読んだ分の続きは、次に読むときまで持つので、続けて何度読んでもよい。
 * 入力が閉じたら、残りがなければ undefined を返す。改行で終わらない最後の行は、そのまま返す。
 *
 * 端末の入力を、生のモードにはしない。Ctrl-C は、端末の既定のとおり、プロセスを中断する。
 *
 * @param open 流れを開く関数。
 * @returns 1行ずつ読む口と、流れを手放す関数。
 */
export function createLineReader(
  open: () => ReadableStream<Uint8Array>,
): LineReader {
  const decoder = new TextDecoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let buffered = "";
  let ended = false;
  return {
    read: async () => {
      for (;;) {
        const newline = buffered.indexOf("\n");
        if (newline >= 0) {
          const line = buffered.slice(0, newline);
          buffered = buffered.slice(newline + 1);
          return line.replace(/\r$/, "");
        }
        if (ended) {
          const rest = buffered;
          buffered = "";
          return rest === "" ? undefined : rest.replace(/\r$/, "");
        }
        reader ??= open().getReader();
        const { done, value } = await reader.read();
        if (done) {
          ended = true;
          buffered += decoder.decode();
        } else {
          buffered += decoder.decode(value, { stream: true });
        }
      }
    },
    close: async () => {
      await reader?.cancel();
    },
  };
}

// 1回に読む大きさ(バイト)。端末は、1回の読み取りで、打ち終えた1行を渡す。
const CHUNK_BYTES = 4096;

/**
 * 頼まれたときだけ読む流れを作る。先読みをしない。
 *
 * 端末の入力に使う。先読みすると、次に動かすコマンド(`sudo` など)が受け取るはずの打鍵を、横取りするためである。
 * `Bun.stdin.stream()` は、1行を渡した後も、次の読み取りを始めている(Bun 1.5.0 で確かめた)。
 *
 * @param read 入力を `chunk` に読み、読んだバイト数を返す関数。閉じていれば 0 を返す。
 */
export function streamOnDemand(
  read: (chunk: Uint8Array) => Promise<number>,
): ReadableStream<Uint8Array> {
  return new ReadableStream(
    {
      pull: async (controller) => {
        const chunk = new Uint8Array(CHUNK_BYTES);
        const count = await read(chunk);
        if (count === 0) controller.close();
        else controller.enqueue(chunk.subarray(0, count));
      },
    },
    { highWaterMark: 0 },
  );
}
