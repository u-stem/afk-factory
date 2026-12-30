/**
 * 取得の道具が、相手の返した HTTP の誤りで失敗したときに書く行の形を作る。
 *
 * 行の全体の形で絞る。コマンドが、自分の試験の失敗として書く番号と、取り違えないため。
 * 数える番号と操作は、使う側が決める。
 *
 * @param statuses 数える番号の、正規表現の断片。
 * @param bunMethods Bun の行で数える HTTP の操作の、正規表現の断片。
 * @returns 1行ずつ、前後の空白を除いて当てる形。Bun、npm、curl、git の順。
 */
export function refusedFetchForms(
  statuses: string,
  bunMethods: string,
): readonly RegExp[] {
  return [
    `^error: (?:${bunMethods}) https?://\\S+ - (?:${statuses})$`,
    `^npm (?:ERR!|error) code E(?:${statuses})$`,
    `^curl: \\(22\\) The requested URL returned error: (?:${statuses})\\b`,
    `^fatal: unable to access '[^']+': The requested URL returned error: (?:${statuses})$`,
  ].map((form) => new RegExp(form));
}
