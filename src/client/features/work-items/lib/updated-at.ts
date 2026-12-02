/**
 * 属性の欄に「更新日時」を出すかを決める。
 *
 * 表示の文字が登録日時と同じなら出さない。一度も直していない項目と、登録と同じ分に直した項目で、
 * 同じ文字が2つ並ぶのを防ぐため。
 *
 * @param createdAt 登録日時(ISO 8601)。
 * @param updatedAt 更新日時(ISO 8601)。
 * @param format 画面で日時を書く書式。
 */
export function showsUpdatedAt(
  createdAt: string,
  updatedAt: string,
  format: (date: Date) => string,
): boolean {
  return format(new Date(createdAt)) !== format(new Date(updatedAt));
}
