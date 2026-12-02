import { z } from "zod";

import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { parseStored } from "@/client/features/work-items/lib/draft";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import { isWorkItemKind } from "@/client/features/work-items/lib/work-item-labels";

/** 編集のダイアログの入力。追加の入力と同じ項目を持つ。 */
export type EditFormValues = WorkItemFormValues;

/**
 * 編集の下書きを置く localStorage のキー。項目ごとに分ける。
 *
 * @param id 作業項目の ID。
 * @returns localStorage のキー。
 */
export function editDraftKey(id: string): string {
  return `work-item-edit-draft:${id}`;
}

/**
 * 保存した編集の下書きを、入力に戻す。
 *
 * 知らないキーを持つ下書きは、読めないものとして捨てる。入力の項目が変わった後に、古い形を半端に戻さないため。
 * 知らない種別は、保存した種別に戻す。後で種別が減っても、ほかの入力は残すため。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param savedKind 項目の保存した種別。
 * @returns 入力。読めない値なら undefined。
 */
export function parseEditDraft(
  saved: string | null,
  savedKind: WorkItemKind,
): EditFormValues | undefined {
  return parseStored(
    saved,
    z.strictObject({
      title: z.string(),
      // catch は無い値も受けてしまうので、キーが無い下書きを通さないために transform を使う。
      kind: z
        .string()
        .transform((kind) => (isWorkItemKind(kind) ? kind : savedKind)),
      description: z.string(),
    }),
  );
}

/**
 * 入力のうち、保存した値と違う項目を返す。そのまま更新の API に送る。
 *
 * 空白を除くなどの決まりは画面に書かないので、入力そのままで比べる。
 *
 * @param values 今の入力。
 * @param saved 保存した値。
 * @returns 違う項目だけを持つ値。1つも違わなければ undefined。
 */
export function changedFields(
  values: EditFormValues,
  saved: EditFormValues,
): Partial<EditFormValues> | undefined {
  const changes = {
    ...(values.title === saved.title ? {} : { title: values.title }),
    ...(values.kind === saved.kind ? {} : { kind: values.kind }),
    ...(values.description === saved.description
      ? {}
      : { description: values.description }),
  };
  return Object.keys(changes).length === 0 ? undefined : changes;
}

/**
 * 編集の入力を、保存する下書きの文字列にする。
 *
 * @param values 今の入力。
 * @param saved 保存した値。
 * @returns 保存する文字列。入力が保存した値と同じなら null で、下書きを消すことを表す。
 */
export function serializeEditDraft(
  values: EditFormValues,
  saved: EditFormValues,
): string | null {
  if (changedFields(values, saved) === undefined) return null;
  return JSON.stringify({
    title: values.title,
    kind: values.kind,
    description: values.description,
  });
}

/**
 * 項目が読み直されたときの入力を返す。手を付けていない項目だけを、読み直した値に揃える。
 *
 * 手を付けた項目まで揃えると、入力が消える。
 * 手を付けていない項目を古い値のまま残すと、画面の値と食い違い、下書きにも古い値が残る。
 *
 * @param values 今の入力。
 * @param baseline 入力と比べている、読み直す前の保存した値。
 * @param saved 読み直した保存した値。
 * @returns 新しい入力。
 */
export function rebaseEditValues(
  values: EditFormValues,
  baseline: EditFormValues,
  saved: EditFormValues,
): EditFormValues {
  return {
    title: values.title === baseline.title ? saved.title : values.title,
    kind: values.kind === baseline.kind ? saved.kind : values.kind,
    description:
      values.description === baseline.description
        ? saved.description
        : values.description,
  };
}
