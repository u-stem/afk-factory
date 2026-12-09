/**
 * バイト列から、git が blob に付ける ID を求める。
 *
 * `git hash-object --no-filters` と同じ値になる。書き出したファイルが、木の blob とバイトまで同じかを、文字列への復号を通さずに比べるため。
 *
 * @param bytes ファイルの中身。
 * @param idLength 木の項目の ID の長さ。40 なら SHA-1 で、64 なら SHA-256 のリポジトリ。
 * @returns 16進の ID。
 */
export function gitBlobId(bytes: Uint8Array, idLength: number): string {
  const hasher = new Bun.CryptoHasher(idLength === 64 ? "sha256" : "sha1");
  hasher.update(`blob ${bytes.byteLength}\0`);
  hasher.update(bytes);
  return hasher.digest("hex");
}
