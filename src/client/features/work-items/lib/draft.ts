import { z } from "zod";

import {
  type AddFormValues,
  createEmptyForm,
  DEFAULT_KIND,
  isBlankForm,
  settleProductOnOpen,
} from "@/client/features/work-items/lib/add-form";
import { isWorkItemKind } from "@/client/features/work-items/lib/work-item-labels";

// 知らないキーを持つ下書きは、読めないものとして捨てる。空の入力から始まり、マウント時の下書きの書き込みで、そのキーも消える。
// 入力の項目が変わった後に、古い形の下書きの値を、半端に戻さないため。
const draftSchema = z.strictObject({
  title: z.string(),
  // 後で種別が減っても、ほかの入力は残す。
  // catch は無い値も受けてしまうので、キーが無い下書きを通さないために transform を使う。
  kind: z
    .string()
    .transform((kind) => (isWorkItemKind(kind) ? kind : DEFAULT_KIND)),
  description: z.string(),
  // 選んだときだけ持つ。キーのない下書き(プロダクトを足す前のものも含む)は、選んでいないとして読む。
  productId: z.string().nullable().optional(),
  // プロダクトと同じく、選んだときだけ持つ。キーのない下書き(リポジトリを足す前のものも含む)は、選んでいないとして読む。
  repository: z.string().nullable().optional(),
});

/**
 * localStorage に保存した JSON を読み、形を確かめる。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param schema 形の定義。
 * @returns 読めた値。保存がないか、JSON でないか、形が合わなければ undefined。
 */
export function parseStored<T>(
  saved: string | null,
  schema: z.ZodType<T>,
): T | undefined {
  if (saved === null) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(saved);
  } catch {
    return undefined;
  }
  const result = schema.safeParse(json);
  return result.success ? result.data : undefined;
}

/**
 * 保存した下書きを、ダイアログの入力に戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @returns 入力。読めない値なら undefined。
 */
export function parseDraft(saved: string | null): AddFormValues | undefined {
  const draft = parseStored(saved, draftSchema);
  return draft === undefined
    ? undefined
    : { ...draft, productId: draft.productId, repository: draft.repository };
}

/**
 * ダイアログの入力を、保存する文字列にする。
 *
 * プロダクトとリポジトリは、選んだときだけ保存する。
 *
 * @param values ダイアログの入力。
 * @returns 保存する文字列。何も書いていなければ null で、保存を消すことを表す。プロダクトかリポジトリだけを選んだ入力も、何も書いていないとみなす。
 */
export function serializeDraft(values: AddFormValues): string | null {
  if (isBlankForm(values)) return null;
  return JSON.stringify({
    title: values.title,
    kind: values.kind,
    description: values.description,
    ...(values.productId === undefined ? {} : { productId: values.productId }),
    ...(values.repository === undefined
      ? {}
      : { repository: values.repository }),
  });
}

/** 保存を読んだ結果。保存が使えないことと、下書きがないことを分ける。 */
export type DraftRead<T> =
  | { readonly kind: "draft"; readonly values: T }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" };

/**
 * ダイアログを開いたときに、画面に出す入力を決める。
 *
 * 別のタブで下書きが書かれたり消されたりした変化を、開いたときに取り込むために使う。
 *
 * @param read 開いたときに保存から読んだ結果。
 * @param current 今の入力。
 * @returns 出す入力。変える必要がなければ `current` そのもの。
 */
export function resolveOnOpen(
  read: DraftRead<AddFormValues>,
  current: AddFormValues,
): AddFormValues {
  switch (read.kind) {
    case "draft":
      return serializeDraft(current) === serializeDraft(read.values)
        ? current
        : read.values;
    case "none":
      return isBlankForm(current) ? current : createEmptyForm();
    case "unavailable":
      return current;
  }
}

/**
 * 前の開き方で始めた追加が成功したとき、開き直した後の開き方をどうするか。
 *
 * `adopt` は、続けて追加の成功と同じく、入力を空に戻して知らせる。`clearDraft` は、下書きだけを消す。`keep` は何もしない。
 */
type EarlierAddOutcome = "adopt" | "clearDraft" | "keep";

/**
 * 前の開き方で始めた追加が成功したとき、開き直した後の開き方の入力と下書きをどうするかを決める。
 *
 * 開き直すと、追加の途中の入力が下書きから戻る。それが出たままだと、もう一度追加して二重になる。
 * 開き直した後に手を入れた入力は、その開き方のものなので変えない。
 * 比べ方は `resolveOnOpen` と同じく、下書きにしたときの文字列で比べる。
 * プロダクトは、どれも開いたときと同じく整えてから比べる(`settleProductOnOpen`)。
 * 選んだプロダクトが消えていると、送るのは初期値で、開き直した入力からは選択が外れる。整えずに比べると、追加した入力のままでも違うとみなし、二重に追加できてしまうため。
 *
 * @param state.open 開き直した後の開き方が、いま開いているか。
 * @param state.current 開き直した後の開き方の、今の入力。
 * @param state.stored 保存から読んだ下書き。
 * @param state.submitted 追加した入力。
 * @param state.aliveProductIds 生きているプロダクトの ID。
 * @returns 開いていて、入力が追加した入力のままなら `adopt`。
 *   そうでなく、下書きが追加した入力のままなら `clearDraft`。どちらでもなければ `keep`。
 */
export function judgeEarlierAdd(state: {
  open: boolean;
  current: AddFormValues;
  stored: DraftRead<AddFormValues>;
  submitted: AddFormValues;
  aliveProductIds: ReadonlySet<string>;
}): EarlierAddOutcome {
  const settled = (values: AddFormValues) =>
    serializeDraft(settleProductOnOpen(values, state.aliveProductIds));
  const submitted = settled(state.submitted);
  if (state.open && settled(state.current) === submitted) {
    return "adopt";
  }
  if (
    state.stored.kind === "draft" &&
    settled(state.stored.values) === submitted
  ) {
    return "clearDraft";
  }
  return "keep";
}

/**
 * 消した項目を戻すときに、書き戻す下書きを返す。
 *
 * 消してから戻すまでの間に、同じ項目の下書きができていれば、そちらを残す。
 *
 * @param taken 消したときに取り出した下書き。なければ null。
 * @param current 今、保存してある下書き。なければ null。
 * @returns 書き戻す文字列。書き戻さないなら null。
 */
export function draftToReturn(
  taken: string | null,
  current: string | null,
): string | null {
  return current === null ? taken : null;
}
