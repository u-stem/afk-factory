import type {
  PostTextPreparer,
  RewrittenMarkdown,
} from "@/server/application/ports/post-text-preparer";
import { withoutImageReferences } from "@/server/domain/image-references";
import type { LocalNames } from "@/server/domain/local-names";
import { applyEdits, type Edit } from "@/server/domain/post-markdown-scan";
import { stripHidden } from "@/server/domain/post-text";
import {
  parseMarkdown,
  walkSpans,
} from "@/server/infrastructure/markdown/markdown-tree";
import { rewriteMarkdown } from "@/server/infrastructure/markdown/post-markdown";

// 投稿しない `suggestion` の囲みの代わりに書く文。
const OMITTED_SUGGESTION =
  "（変更の提案は、添付した画像への参照を含むので、省きました。）";

// 参照を除く間、`suggestion` の囲みの代わりに置く印。`stripHidden` が取り除く文字なので、文にはない。
const HELD = "\u0001";

// 作業項目の画像への参照を除く。
// `suggestion` の囲みの中身は、「変更を確定する」で、そのままコミットされる。一部だけを除くと、ファイルの画像を消す提案になる。
// 参照を含む囲みは、囲みごと文に替える。含まない囲みは、囲みの外の定義で中身が変わらないよう、外して守る。
function withoutImages(text: string): string {
  const edits: Edit[] = [];
  const held: string[] = [];
  walkSpans(parseMarkdown(text), (node, span) => {
    if (node.type !== "code" || node.lang !== "suggestion") return true;
    const block = text.slice(span.start, span.end);
    if (withoutImageReferences(block) !== block) {
      edits.push({ ...span, text: OMITTED_SUGGESTION });
      return false;
    }
    edits.push({ ...span, text: `${HELD}${held.length}${HELD}` });
    held.push(block);
    return false;
  });
  return held.reduce(
    (written, block, index) =>
      written.replace(`${HELD}${index}${HELD}`, () => block),
    withoutImageReferences(applyEdits(text, edits)),
  );
}

/**
 * エージェントが書いた Markdown を、GitHub に書く文にする。
 *
 * 1. 行の区切りを `\n` にそろえ、見えない文字を取り除く(`stripHidden`)。見えない文字で、語やパスを割られないため、読む前に行う
 * 2. 作業項目の画像への参照を取り除く(`withoutImageReferences`)。3 で、画像がリンクに変わり、パスが短い名前に変わるので、その前に行う
 *    参照を含む `suggestion` の囲みは、囲みごと、省いたことを伝える1行に替える。1行の文(`inline`)では、囲みにならないので、分けない
 * 3. 木に読んで書き換える(`rewriteMarkdown`)
 * 長さは切らない。長さの上限は、報告を作るとき(`toReviewReport`)と、答えを受け取るときに決める。
 *
 * @param text エージェントが書いた Markdown。
 * @param names この Mac の名前。
 * @param mode `block` は、複数の行。`inline` は、題や箇条書きの1項目のように、行の途中に置く1行の文。
 */
export function preparePostText(
  text: string,
  names: LocalNames,
  mode: "block" | "inline" = "block",
): RewrittenMarkdown {
  return rewriteMarkdown(
    stripHidden(text),
    names,
    mode,
    mode === "block" ? withoutImages : withoutImageReferences,
  );
}

/** 文を Markdown として読んで書き換える、`PostTextPreparer` の実装を作る。 */
export function createPostTextPreparer(): PostTextPreparer {
  return { prepare: preparePostText };
}
