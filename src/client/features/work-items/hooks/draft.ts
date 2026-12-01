import { z } from "zod";
import {
  type AddFormValues,
  createEmptyForm,
  DEFAULT_KIND,
  isBlankForm,
  MAX_CRITERIA_ROWS,
} from "@/client/features/work-items/hooks/add-form";
import { isWorkItemKind } from "@/client/features/work-items/hooks/work-item-labels";

// 行の ID は保存しない。画面の中だけの値なので、読み戻すときに振り直す。
const draftSchema = z.object({
  title: z.string(),
  // 後で種別が減っても、ほかの入力は残す。
  kind: z.string().refine(isWorkItemKind).catch(DEFAULT_KIND),
  description: z.string(),
  acceptanceCriteria: z.array(z.string()),
});

/**
 * 保存した下書きを、ダイアログの入力に戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param createRowId 受け入れ条件の行に振る ID を作る関数。
 * @returns 入力。読めない値なら undefined。受け入れ条件は、上限までの行に切り詰め、空なら空の1行にする。
 */
export function parseDraft(
  saved: string | null,
  createRowId: () => string,
): AddFormValues | undefined {
  if (saved === null) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(saved);
  } catch {
    return undefined;
  }
  const result = draftSchema.safeParse(json);
  if (!result.success) return undefined;
  const { title, kind, description, acceptanceCriteria } = result.data;
  const texts = acceptanceCriteria.slice(0, MAX_CRITERIA_ROWS);
  return {
    title,
    kind,
    description,
    rows: (texts.length > 0 ? texts : [""]).map((text) => ({
      id: createRowId(),
      text,
    })),
  };
}

/**
 * ダイアログの入力を、保存する文字列にする。
 *
 * @param values ダイアログの入力。
 * @returns 保存する文字列。何も書いていなければ null で、保存を消すことを表す。
 */
export function serializeDraft(values: AddFormValues): string | null {
  if (isBlankForm(values)) return null;
  return JSON.stringify({
    title: values.title,
    kind: values.kind,
    description: values.description,
    acceptanceCriteria: values.rows.map((row) => row.text),
  });
}

/** 保存を読んだ結果。保存が使えないことと、下書きがないことを分ける。 */
export type DraftRead =
  | { readonly kind: "draft"; readonly values: AddFormValues }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" };

/**
 * ダイアログを開いたときに、画面に出す入力を決める。
 *
 * 別のタブで下書きが書かれたり消されたりした変化を、開いたときに取り込むために使う。
 *
 * @param read 開いたときに保存から読んだ結果。
 * @param current 今の入力。
 * @param createRowId 空の入力の行に振る ID を作る関数。
 * @returns 出す入力。変える必要がなければ `current` そのもの(行の ID を振り直さないため)。
 */
export function resolveOnOpen(
  read: DraftRead,
  current: AddFormValues,
  createRowId: () => string,
): AddFormValues {
  switch (read.kind) {
    case "draft":
      return serializeDraft(current) === serializeDraft(read.values)
        ? current
        : read.values;
    case "none":
      return isBlankForm(current) ? current : createEmptyForm(createRowId());
    case "unavailable":
      return current;
  }
}
