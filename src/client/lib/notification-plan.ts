import type { AttentionEntry } from "@/shared/attention-text";

const CI_FAILED: AttentionEntry["kind"] = "pull_request_ci_failed";

/** 一覧から消えた CI の失敗の、知らせ済みの印を残す数。保存を増やし続けないため。 */
export const KEPT_CI_FAILURES = 100;

/** 通知の出し入れの計画。 */
type NotificationPlan<T> = {
  /** 今、通知を出す項目。 */
  readonly show: readonly T[];
  /** 知らせ済みとして覚える `key`。今ある項目と、一覧から消えた CI の失敗の分。 */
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
 * - CI の失敗の印だけは、一覧から消えても、新しいほうから `KEPT_CI_FAILURES` 件残す。修正依頼の間だけ消えて、push がなければ、同じ失敗が戻るため。CI の流し直しの間も、同じである。見つけ直した失敗は `key` が替わるので、また知らせる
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
  const goneCiFailures = new Set(
    input.handled
      .filter((key) => !present.has(key) && key.startsWith(`${CI_FAILED}:`))
      .slice(-KEPT_CI_FAILURES),
  );
  const added = input.entries.filter((entry) => !known.has(entry.key));
  return {
    show: input.looking ? [] : added,
    handled: [
      ...input.handled.filter(
        (key) => present.has(key) || goneCiFailures.has(key),
      ),
      ...added.map((entry) => entry.key),
    ],
    close: input.shown.filter((tag) => !present.has(tag)),
  };
}
