import { parseSync } from "oxc-parser";

// コメントの中の、バッククォートで囲んだ1行の文字列。
const QUOTED = /`([^`\n]+)`/g;

// 名前1つ。呼び出しの `()` は付いていてもよい。
const SINGLE_NAME = /^([A-Za-z_$][\w$]*)(?:\(\))?$/;

// ただの単語と区別できる形。途中に大文字があるか、アンダースコアを持つ。
const LOOKS_LIKE_A_NAME = /[a-z][A-Z]|^[A-Z][a-z]+[A-Z]|_/;

const WORD = /[A-Za-z_$][\w$]*/g;

/** コメントが、バッククォートで挙げた名前。`line` は1から数える。 */
export type CommentName = {
  readonly path: string;
  readonly line: number;
  readonly name: string;
};

/**
 * 文の中の、名前になりうる語を返す。
 *
 * @param text コードか設定ファイルの中身。
 */
export function wordsIn(text: string): string[] {
  return text.match(WORD) ?? [];
}

// コメント1つが挙げた名前。`firstLine` は、コメントが始まる行である。
function namesIn(
  path: string,
  comment: string,
  firstLine: number,
): CommentName[] {
  return comment.split("\n").flatMap((text, offset) =>
    Array.from(text.matchAll(QUOTED)).flatMap((match) => {
      const name = SINGLE_NAME.exec(match[1] ?? "")?.[1];
      return name === undefined || !LOOKS_LIKE_A_NAME.test(name)
        ? []
        : [{ path, line: firstLine + offset, name }];
    }),
  );
}

/**
 * ソースファイルを、コメントの外の語と、コメントが挙げた名前に分ける。
 *
 * 文字列の中の `/*` などをコメントと取り違えないように、パーサーで分ける。
 *
 * @param file `path` は、拡張子で言語を決める。
 * @returns `words` はコメントの外の語で、`names` はコメントが挙げた名前である。
 * @throws 構文として読めないとき。読めないまま、名前を見落とさないため。
 */
export function readSource(file: {
  readonly path: string;
  readonly text: string;
}): { readonly words: string[]; readonly names: CommentName[] } {
  const { path, text } = file;
  const { comments, errors } = parseSync(path, text);
  if (errors.length > 0) {
    throw new Error(`Cannot parse ${path}: ${errors[0]?.message}`);
  }
  let code = "";
  let end = 0;
  for (const comment of comments) {
    code += `${text.slice(end, comment.start)} `;
    end = comment.end;
  }
  code += text.slice(end);
  return {
    words: wordsIn(code),
    names: comments.flatMap((comment) =>
      namesIn(
        path,
        comment.value,
        text.slice(0, comment.start).split("\n").length,
      ),
    ),
  };
}

/**
 * コメントが挙げた名前のうち、コードのどこにもないものを返す。
 *
 * `_` で終わる名前は、名前の前半とみなし、その後に続く語があればよい。
 *
 * @param names コメントが挙げた名前。
 * @param known コードと設定ファイルにある語。
 */
export function missingNames(
  names: readonly CommentName[],
  known: ReadonlySet<string>,
): CommentName[] {
  const words = [...known];
  return names.filter(({ name }) =>
    name.endsWith("_")
      ? !words.some((word) => word.startsWith(name))
      : !known.has(name),
  );
}
