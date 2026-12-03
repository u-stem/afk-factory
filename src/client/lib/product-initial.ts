const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * プロダクトの名前の、最初の1文字(書記素)を返す。プロダクトの印に入れる。
 *
 * 国旗のような、いくつかの符号で1文字になるものも、1文字として返す。
 * 大文字には変えない。名前の見た目のまま出すため。
 *
 * @param name プロダクトの名前。
 * @returns 最初の1文字。空の名前なら空文字。
 */
export function productInitial(name: string): string {
  const [first] = graphemes.segment(name);
  return first?.segment ?? "";
}
