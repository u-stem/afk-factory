import { realpathSync } from "node:fs";

/**
 * リンクをたどった後のパスを返す。
 *
 * `sandbox-exec` と codex の権限プロファイルは、たどった後のパスで比べる。
 *
 * @param path 絶対パス。
 * @returns たどった後のパス。まだなければ、渡したパスのまま。
 */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
