/**
 * ホームの下のパスを、`~/…` に短くする。端末に見せるときだけ使う。
 *
 * 打つコマンドの中のパスには使わない。引用符で囲むと、シェルが `~` を広げないため。
 *
 * @param path 絶対パス。
 * @param home ホームのフォルダ。
 * @returns ホームの下なら `~` から始まるパス。そうでなければ、そのまま。
 */
export function homeRelative(path: string, home: string): string {
  if (home === "" || home === "/") return path;
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
