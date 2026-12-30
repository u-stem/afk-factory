// macOS が、利用者ごとに決めたフォルダの名前。`TMPDIR` を変えても、`mktemp` や `codesign` は、こちらを使う。
const NAMES = ["DARWIN_USER_TEMP_DIR", "DARWIN_USER_CACHE_DIR"];

/**
 * macOS が利用者ごとに決めた、一時フォルダとキャッシュのフォルダを読む。
 *
 * @param command 名前を渡すと、フォルダを書くコマンド。省くと `getconf` で、テストだけが替える。
 * @returns 2つのフォルダの絶対パス。macOS でなければ空。
 */
export function readSystemTempFolders(
  command = "/usr/bin/getconf",
): readonly string[] {
  return NAMES.flatMap((name) => {
    const result = Bun.spawnSync([command, name]);
    return result.success ? [result.stdout.toString().trim()] : [];
  });
}
