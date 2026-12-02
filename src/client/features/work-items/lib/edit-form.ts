import { z } from "zod";
import { parseStored } from "@/client/features/work-items/lib/draft";

/** 編集モードの入力。種別は属性の欄でその場で保存するので、ここでは扱わない。 */
export type EditFormValues = {
  readonly title: string;
  readonly description: string;
};

/**
 * 編集の下書きを置く localStorage のキー。項目ごとに分ける。
 *
 * @param id 作業項目の ID。
 * @returns 下書きのキー。
 */
export function editDraftKey(id: string): string {
  return `work-item-edit-draft:${id}`;
}

// 知らないキーを持つ下書きは、読めないものとして捨てる。入力の項目が変わった後に、古い形を半端に戻さないため。
const editDraftSchema = z.strictObject({
  title: z.string(),
  description: z.string(),
});

/**
 * 保存した編集の下書きを、入力に戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @returns 入力。読めない値なら undefined。
 */
export function parseEditDraft(
  saved: string | null,
): EditFormValues | undefined {
  return parseStored(saved, editDraftSchema);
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
    description: values.description,
  });
}

/**
 * 改行を空白に替える。タイトルは1行なので、貼り付けた改行を残さない。
 *
 * @param text 入力された文字列。
 * @returns 改行を空白に替えた文字列。
 */
export function toSingleLine(text: string): string {
  return text.replaceAll(/\r\n|\r|\n/g, " ");
}
