// 答えの中で押せるリンクの行き先。ドキュメントのページと、作業項目の詳細だけである。
// 答えはエージェントが書く文なので、行き先を、決まった形だけに絞る。

// 同じ書き方のページへのリンク(`./cli.md#入れる`)。文書の中の書き方を写した答えでも、押せるようにする。
const GUIDE_FILE = /^\.\/([\w-]+)\.md(#[^\s]*)?$/;

// 画面の中のパス。`.` を受けないので、`..` で別の所へは出られない。`//` で始まる外の URL にもならない。
const APP_PATH =
  /^\/(?:docs\/[\w-]+|items\/[\w-]+(?:\/(?:runs|log|result))?)(?:#[^\s]*)?$/;

/**
 * 答えのリンクの行き先を、画面の行き先にする。
 *
 * @param href 答えに書かれた行き先。
 * @returns 押せる行き先。ドキュメントのページと作業項目でなければ undefined。
 */
export function inAppHref(href: string): string | undefined {
  const file = GUIDE_FILE.exec(href);
  if (file !== null) return `/docs/${file[1]}${file[2] ?? ""}`;
  return APP_PATH.test(href) ? href : undefined;
}
