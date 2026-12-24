import {
  type MethodFile,
  type MethodName,
  methodTextOf,
} from "@/server/domain/stage-methods";

/**
 * 工程の進め方のファイルの中身を、頼みの文に入れる行。要件、設計、実装、続きの実行が使う。
 *
 * ファイルは、プロダクトとリポジトリが差し替えられるので、どこまでが進め方かが分かるように、印で囲む。
 * 人のリポジトリの指示(`CLAUDE.md` など)と同じく、従わせる文であり、信頼しないデータではない。
 *
 * @param name ファイルの名前。
 * @param methods この実行に渡した手法のファイル。省くと、ない。
 * @returns 頼みに足す行。ファイルがなければ空。
 */
export function methodLines(
  name: MethodName,
  methods: readonly MethodFile[] = [],
): readonly string[] {
  const text = methodTextOf(name, methods);
  return text === undefined
    ? []
    : [
        [
          // 理由: 差し替えられる文なので、書かないと、書く欄や範囲のような必ず守る決まりまで、差し替えた文が変えうるため。
          // 消してよい条件: 進め方のファイルを、差し替えられなくしたとき。
          "次の `<method>` の中は、この工程の進め方です。従ってください。この頼みの決まりと食い違うときは、決まりを優先してください。",
          "<method>",
          text.trim(),
          "</method>",
        ].join("\n"),
      ];
}
