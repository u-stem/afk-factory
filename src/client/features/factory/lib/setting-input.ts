/**
 * 設定の数の欄の文字を、送る数にする。
 *
 * 範囲は確かめない。空や数でない文字は NaN にして、そのまま送り、サーバーが返すエラーを出す。
 * 全角の数字と小数点は、半角として読む。日本語入力のままでも打てるようにするため。
 *
 * @param text 欄の文字。
 * @returns 読んだ数。空か数でなければ NaN。
 */
export function parseSettingInput(text: string): number {
  const normalized = text.normalize("NFKC").trim();
  // Number("") は 0 になるので、空は数でないものとして扱う。
  return normalized === "" ? Number.NaN : Number(normalized);
}

/**
 * 読み直しで値が変わったときに、欄をその値に合わせてよいかを決める。
 *
 * 欄の文字が前の値のままなら、人が触っていないとみなして合わせる。書き方だけが違う(`60.0` など)ときも同じ値とみなす。
 *
 * @param text 欄の今の文字。
 * @param previous 欄が最後に合わせた値。
 * @returns 新しい値に合わせてよいなら true。
 */
export function followsLoader(text: string, previous: number): boolean {
  return parseSettingInput(text) === previous;
}

/**
 * 保存した設定に、欄の打ちかけの値を重ねる。
 *
 * 欄の文字が正の数でない間は、保存した値を使う。打っている途中の空の欄で、知らせが出たり消えたりしないようにするため。
 *
 * @param saved 保存した設定。
 * @param texts 欄の文字。欄を描く前の項目は持たない。
 * @returns 項目ごとの値。
 */
export function typedSettings<Values extends object>(
  saved: Values,
  texts: Readonly<Record<string, string | undefined>>,
): Values {
  const typed = Object.entries(texts).flatMap(([field, text]) => {
    const value = parseSettingInput(text ?? "");
    return Number.isFinite(value) && value > 0 ? [[field, value]] : [];
  });
  return { ...saved, ...Object.fromEntries(typed) };
}
