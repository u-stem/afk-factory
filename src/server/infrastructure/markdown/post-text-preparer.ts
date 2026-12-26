import type {
  PostTextPreparer,
  RewrittenMarkdown,
} from "@/server/application/ports/post-text-preparer";
import { withoutImageReferences } from "@/server/domain/image-references";
import type { LocalNames } from "@/server/domain/local-names";
import { stripHidden } from "@/server/domain/post-text";
import { rewriteMarkdown } from "@/server/infrastructure/markdown/post-markdown";

/**
 * エージェントが書いた Markdown を、GitHub に書く文にする。
 *
 * 1. 行の区切りを `\n` にそろえ、見えない文字を取り除く(`stripHidden`)。見えない文字で、語やパスを割られないため、読む前に行う
 * 2. 作業項目の画像への参照を取り除く(`withoutImageReferences`)。木に読むと、画像がリンクに変わり、パスが短い名前に変わるので、読む前に行う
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
    withoutImageReferences(stripHidden(text)),
    names,
    mode,
  );
}

/** 文を Markdown として読んで書き換える、`PostTextPreparer` の実装を作る。 */
export function createPostTextPreparer(): PostTextPreparer {
  return { prepare: preparePostText };
}
