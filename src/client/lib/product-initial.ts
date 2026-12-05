const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * プロダクトの名前の、最初の1文字(書記素)を返す。プロダクトの印に入れる。
 *
 * 国旗のような、いくつかの符号で1文字になるものも、1文字として返す。
 * 大文字のある文字は大文字にする。小さな印の中では、小文字(「s」「m」)より大文字のほうが読みやすいため。
 * 日本語、数字、記号は、大文字と小文字がないので、そのまま返す。
 * 大文字にすると2文字になるもの(「ß」→「SS」)は、そのまま返す。印には1文字だけ入れるため。
 *
 * @param name プロダクトの名前。
 * @returns 最初の1文字。空の名前なら空文字。
 */
export function productInitial(name: string): string {
  const [first] = graphemes.segment(name);
  if (first === undefined) return "";
  const upper = first.segment.toUpperCase();
  return [...graphemes.segment(upper)].length === 1 ? upper : first.segment;
}
