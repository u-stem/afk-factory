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
import {
  rewriteMarkdown,
  tagsAsText,
} from "@/server/infrastructure/markdown/post-markdown";

// 投稿しない `suggestion` の囲みの代わりに書く文。
const OMITTED_SUGGESTION =
  "（変更の提案は、添付した画像への参照を含むので、省きました。）";

// 参照を除く間、`suggestion` の囲みの代わりに置く印。`stripHidden` が取り除く文字なので、文にはない。
const HELD = "\u0001";

// HTML の節の中の、`suggestion` の囲み。閉じていなければ、節の終わりまで。
const HIDDEN_SUGGESTION =
  /((?:`{3,}|~{3,})[ \t]*suggestion[\s\S]*?(?:\n[ \t>]*(?:`{3,}|~{3,})|$))/;

// HTML のすぐ後に続く `suggestion` の囲みは、HTML の節の一部と読まれ、囲みとして見つからない。
// 後の書き換えが、HTML のタグを文字にすると、囲みに戻る。その前に囲みを調べられるよう、隠しているタグだけを、先に文字にする。
// タグの中の参照は、文字にすると、タグごと除けなくなるので、その前に除く。
// タグを文字にすると、後ろの読み方が変わり、別の囲みが隠れることがあるので、なくなるまで繰り返す。繰り返すたびに `<` が減るので、必ず終わる。
function withShownSuggestions(text: string): string {
  let current = text;
  for (;;) {
    const edits: Edit[] = [];
    walkSpans(parseMarkdown(current), (node, { start, end }) => {
      if (node.type !== "html") return true;
      // 囲みと、囲みの外が、交互に並ぶ。
      const parts = current.slice(start, end).split(HIDDEN_SUGGESTION);
      if (parts.length > 1) {
        const shown = parts.map((part, index) =>
          index % 2 === 1 ? part : tagsAsText(withoutImageReferences(part)),
        );
        edits.push({ start, end, text: shown.join("") });
      }
      return false;
    });
    if (edits.length === 0) return current;
    current = applyEdits(current, edits);
  }
}

// 作業項目の画像への参照を除く。
// `suggestion` の囲みの中身は、「変更を確定する」で、そのままコミットされる。一部だけを除くと、ファイルの画像を消す提案になる。
// 参照を含む囲みは、囲みごと文に替える。含まない囲みは、囲みの外の定義で中身が変わらないよう、外して守る。
function withoutImages(written: string): string {
  if (withoutImageReferences(written) === written) return written;
  const text = withShownSuggestions(written);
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
    (rest, block, index) => rest.replace(`${HELD}${index}${HELD}`, () => block),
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
