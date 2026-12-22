/**
 * ログの行から、末尾の呼び出しの場所を除く。場所はテストのファイルの行で変わるので、行の全体を比べるテストで使う。
 *
 * @param line ログの1行。
 * @returns 末尾の ` at ...` を除いた行。場所がなければ、そのまま。
 */
export function withoutFrame(line: string): string {
  return line.replace(/ at (?:[^()]*\()?[^()]*:\d+:\d+\)?$/, "");
}

/**
 * 失敗した問い合わせの例外の形を作る。文と値には、ログに出てはいけない `SECRET` を入れる。
 *
 * @returns drizzle の `DrizzleQueryError` と同じく、`query` と `params` を持つ例外。
 */
export function failedQuery(): Error {
  return Object.assign(new Error("Failed query: q\nparams: SECRET title"), {
    query: "q",
    params: ["SECRET title"],
  });
}
