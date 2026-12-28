import { z } from "zod";

import { entityId } from "@/server/presentation/entity-id";
import {
  MAX_REQUEST_BODY_BYTES,
  SEARCH_MAX_LENGTH,
} from "@/server/presentation/request-limits";
import { pageLimit } from "@/server/presentation/schemas/common";
import { workFilterText } from "@/server/presentation/schemas/work-filter";

// 形だけを見る。文字数などの決まりは domain が見る。
// プロダクトは、省くと未定(null)にする。生きているかは domain が見る。
// リポジトリは正式な表記(owner/name)で送り、省くと選ばない(null)にする。プロダクトにあるかは domain が見る。
const addWorkItemBody = z.object({
  title: z.string(),
  kind: z.string(),
  description: z.string().default(""),
  productId: entityId.nullable().default(null),
  repository: z.string().nullable().default(null),
});

// 足す前の確かめの本文。追加の本文に、付いている画像の枚数を足す。中身は受けない。確かめるエージェントは、画像を開けないため。
// 省くと0枚にする。MCP の入口は、画像を付けられないので、この定義を使わない。
export const workItemReadinessBody = addWorkItemBody.extend({
  imageCount: z.number().int().nonnegative().optional(),
});

// 開始日時。ISO 8601 の日時で、`Z` か、UTC からのずれ(`+09:00`)が要る。どの時間帯の時刻かを、サーバーが推し量らないため。
// 文字列のまま持つ。送る側(`afkctl` の型)が、送る値と同じ文字列の型で読めるようにするため。日時にするのは `withStartAfter` である。
// 過ぎていないかと、先すぎないかは domain が見る。
export const startAfterText = z.iso.datetime({ offset: true });

/**
 * 本文の開始日時を、文字列から日時にする。null(待たない)と、送らなかったことは、そのまま残す。
 *
 * @param body 形を確かめた本文。
 */
export function withStartAfter<
  T extends { readonly startAfter?: string | null | undefined },
>(body: T): Omit<T, "startAfter"> & { readonly startAfter?: Date | null } {
  const { startAfter, ...rest } = body;
  if (startAfter === undefined) return rest;
  return {
    ...rest,
    startAfter: startAfter === null ? null : new Date(startAfter),
  };
}

// API の追加の本文。`addWorkItemBody` に、画面以外の入口(CLI)が使う2つを足す。MCP の入口は、この定義を使わず、ツールの入力を自分で決める。
// `source` は入口の名乗りで、`cli` だけを受ける。省くと画面(`ui`)にする。`mcp` は名乗れない。
// 名乗りは自己申告で、検査しない。HTTP の API には、呼んだものを見分ける手段がないため(docs/reference/safety.md)。
// `hold` を真にすると、保留で作る。作ってから保留にする間に、自動の着手が始めないようにするため。省くと着手待ちにする。
// `causedBy` は、原因のタスクの ID で、省くか null なら結ばない。結べるかは domain が見る。足す前の確かめ(`workItemReadinessBody`)には持たせない。確かめは、原因のタスクを使わないため。
// `pattern` は、人が選ぶパターンで、null なら種別の既定のパターンを選んだことにする。省くと、着手の前にファクトリーが選ぶ。選べるかは domain が見る。MCP の入口は、パターンを選ばせない。
// `auditProposal` は、改善案の番号で、省くと結ばない。案の行の「タスクを足す」から足すときだけ、画面が送る。案があるかは、保存先が見る。MCP の入口は、この定義を使わないので、結べない。
// `startAfter` は、開始日時で、省くか null なら待たない。足す前の確かめには持たせない。確かめは、開始日時を使わないため。
// `recording` は、「録画を残す」の入切で、省くと切にする。足す前の確かめには持たせない。確かめは、録画を使わないため。
export const addWorkItemApiBody = addWorkItemBody.extend({
  source: z.literal("cli").optional(),
  hold: z.boolean().optional(),
  causedBy: entityId.nullable().optional(),
  pattern: z.string().nullable().optional(),
  auditProposal: z.number().int().positive().optional(),
  startAfter: startAfterText.nullable().optional(),
  recording: z.boolean().optional(),
});

// 画像つきの追加の本文(multipart)。`item` は、追加の本文(`addWorkItemApiBody`)の JSON の文字列。`image` は、画像のファイルで、1枚以上を付ける順に並べる。
// 画面だけの入口なので、`source` は受けない。
// 画像の形式、大きさ、枚数の決まりは domain が見る。
export const addWorkItemWithImagesBody = z.object({
  // 画像のない追加の要求が受けない大きさ(バイト)の値を、ここから受けない。
  item: z
    .string()
    .refine((text) => Buffer.byteLength(text) <= MAX_REQUEST_BODY_BYTES)
    .transform((text, context): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        context.addIssue({ code: "custom" });
        return z.NEVER;
      }
    })
    .pipe(addWorkItemApiBody.omit({ source: true })),
  // 同じ名前の部分が1つだけなら、validator は並びにせずに渡す。
  image: z
    .union([z.file(), z.array(z.file())])
    .transform((image) => [image].flat()),
});

// 送った項目だけを変える。省いた項目は変えない。プロダクトの null は「未定にする」で、省くのとは違う。
// リポジトリの null は「選ばない」で、省くと今の値を残す。ただし、省いてプロダクトを変えると外れる(domain が決める)。
// 追加の定義と分けるのは、追加は説明を省くと空文字にするため。共有すると、説明が黙って消える。
// 原因のタスク(`causedBy`)の null は「結びを外す」で、省くと今の値を残す。種別を不具合から変えるときは、null で外す。
// 開始日時(`startAfter`)の null は「待たない」で、省くと今の値を残す。
// 「録画を残す」(`recording`)は真偽値で、省くと今の値を残す。
// 全項目の定義は、MCP の入口と共有する(`updateWorkItemBody`)。パターン(`pattern`)は、画面と CLI の入口だけが持つので、`updateWorkItemApiBody` が足す。
const updateWorkItemFields = {
  title: z.string().optional(),
  kind: z.string().optional(),
  description: z.string().optional(),
  productId: entityId.nullable().optional(),
  repository: z.string().nullable().optional(),
  causedBy: entityId.nullable().optional(),
  startAfter: startAfterText.nullable().optional(),
  recording: z.boolean().optional(),
};

export const updateWorkItemBody = z.object(updateWorkItemFields).refine(
  (body) =>
    body.title !== undefined ||
    body.kind !== undefined ||
    body.description !== undefined ||
    body.productId !== undefined ||
    body.repository !== undefined ||
    body.causedBy !== undefined ||
    body.startAfter !== undefined ||
    body.recording !== undefined,
  // 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
  // 文は MCP の入口が、そのまま誤りとして返す。
  {
    path: [],
    message:
      "at least one of title, kind, description, productId, repository, causedBy, startAfter, recording is required",
  },
);

// API の変更の本文。`updateWorkItemBody` に、画面と CLI の入口が使うパターンを足す。パターンの null は「種別の既定に戻す」で、省くと今の値を残す。
// `returnPatternToFactory` は、パターンの選びを外して、ファクトリーに選び直させる。真だけを受け、偽は受けない(省くのと同じ意味になるため)。
// 受けられるタスクかは domain が見る。MCP の入口は、これを持たない。
export const updateWorkItemApiBody = z
  .object({
    ...updateWorkItemFields,
    pattern: z.string().nullable().optional(),
    returnPatternToFactory: z.literal(true).optional(),
  })
  .refine(
    (body) =>
      body.pattern !== undefined ||
      body.returnPatternToFactory !== undefined ||
      updateWorkItemBody.safeParse(body).success,
    {
      path: [],
      message:
        "at least one of title, kind, description, productId, repository, causedBy, startAfter, recording, pattern, returnPatternToFactory is required",
    },
  );

// 終わったタスクの一覧の問い合わせ。件数は、画面が「さらに表示」で増やした数を、そのまま送る。
// `search` は、題と番号で探す文。空か空白だけなら、省いたのと同じに全件を返す。
export const finishedWorkItemsQuery = z.object({
  limit: pageLimit,
  productId: entityId.optional(),
  search: z.string().max(SEARCH_MAX_LENGTH).optional(),
});

// 終わったタスクを仕事ごとに読む一覧の問い合わせ。画面の履歴と「最近終了したもの」だけが使う。題の語は、絞る条件(`filter`)に入れる。
export const finishedWorksQuery = finishedWorkItemsQuery
  .omit({ search: true })
  .extend({ filter: workFilterText });

// 終わっていないタスクのうち、条件に当たるものの問い合わせ。
export const unfinishedMatchesQuery = z.object({ filter: workFilterText });

// 並べ替えの本文。`afterId` は直前に来るタスクの ID で、先頭へ動かすときは null を送る。キーは省けない。
// 自分自身の直後へは動かせないので、パスの ID と同じ値も、形の違いとして 400 にする。
// 400 の判定は、ここだけに置く。
export function moveWorkItemBody(id: string) {
  return z
    .object({ afterId: entityId.nullable() })
    .refine((body) => body.afterId !== id, { path: ["afterId"] });
}

// 修正依頼の本文。形だけを見る。空か、上限を超えるかは domain が見る。余計な項目を持つ本文は断る。
export const changeRequestBody = z.strictObject({ content: z.string() });
