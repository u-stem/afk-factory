/** 通知の出し入れの計画。 */
type NotificationPlan<T> = {
  /** 今、通知を出す項目。 */
  readonly show: readonly T[];
  /** 知らせ済みとして覚える `key`。今ある項目の分だけ。 */
  readonly handled: readonly string[];
  /** 通知を閉じる `tag`。項目が消えた通知。 */
  readonly close: readonly string[];
};

/**
 * 今の人の出番と、知らせ済みの印から、通知の出し入れを決める。
 *
 * - 新しい項目は、人がページを見ていないときだけ、1回出す。見えていてフォーカスがあっても、入力が途絶えていれば、見ていない(`isLookingAtPage`)
 * - 人がページを見ているときは、新しい項目を、通知を出さずに知らせ済みにする。見ている人に、通知は要らないため
 * - 知らせ済みの印は、今ある項目の分だけ残す。条件が消えて戻ったときは、また知らせるため
 * - 項目が消えた通知は、閉じる。条件が解けた通知を残さないため
 *
 * @param input `entries` は、今の人の出番。
 *   `handled` は、前に知らせ済みにした `key`。
 *   `shown` は、今出ている通知の `tag`。
 *   `looking` は、人がページを見ているか。
 * @returns 出す項目、覚える `key`、閉じる `tag`。
 */
export function planNotifications<T extends { readonly key: string }>(input: {
  readonly entries: readonly T[];
  readonly handled: readonly string[];
  readonly shown: readonly string[];
  readonly looking: boolean;
}): NotificationPlan<T> {
  const present = new Set(input.entries.map((entry) => entry.key));
  const known = new Set(input.handled);
  const added = input.entries.filter((entry) => !known.has(entry.key));
  return {
    show: input.looking ? [] : added,
    handled: [
      ...input.handled.filter((key) => present.has(key)),
      ...added.map((entry) => entry.key),
    ],
    close: input.shown.filter((tag) => !present.has(tag)),
  };
}
