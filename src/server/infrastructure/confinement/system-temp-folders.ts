// macOS が、利用者ごとに決めたフォルダの名前。`TMPDIR` を変えても、`mktemp` や `codesign` は、こちらを使う。
const NAMES = ["DARWIN_USER_TEMP_DIR", "DARWIN_USER_CACHE_DIR"];

/**
 * macOS が利用者ごとに決めた、一時フォルダとキャッシュのフォルダを読む。
 *
 * @returns 2つのフォルダの絶対パス。macOS でなければ空。
 */
export function readSystemTempFolders(): readonly string[] {
  return NAMES.flatMap((name) => {
    const result = Bun.spawnSync(["/usr/bin/getconf", name]);
    return result.success ? [result.stdout.toString().trim()] : [];
  });
}
