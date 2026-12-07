import type { AttentionEntry } from "@/shared/attention-text";

function keysOf(attention: readonly AttentionEntry[]): string[] {
  return attention.map((entry) => entry.key);
}

/**
 * 通知を入れた時点の人の出番を、知らせ済みにする仕組みを作る。一度に通知が並ばないため。
 *
 * ファクトリーの状態を読めていない間に入れたときは、人の出番が分からない。
 * そのときは、最初に読めた一覧を、知らせ済みにする。そのままだと、読めた後に、すでにある条件がすべて、新しい条件として通知される。
 *
 * @returns 3つの操作。どれも `this` を使わない。
 *   `arm` は、入れたときに呼ぶ。人の出番が読めていれば、知らせ済みにする `key` を返す。読めていなければ、最初の一覧を待つ。
 *   `take` は、人の出番が届くたびに呼ぶ。待っていて、一覧が読めていれば、知らせ済みにする `key` を返し、待つのをやめる。
 *   `cancel` は、切ったときに呼び、待つのをやめる。
 */
export function createBaseline() {
  let waiting = false;

  return {
    arm: (
      attention: readonly AttentionEntry[] | undefined,
    ): string[] | undefined => {
      waiting = attention === undefined;
      return attention === undefined ? undefined : keysOf(attention);
    },
    take: (
      attention: readonly AttentionEntry[] | undefined,
    ): string[] | undefined => {
      if (!waiting || attention === undefined) return undefined;
      waiting = false;
      return keysOf(attention);
    },
    cancel: () => {
      waiting = false;
    },
  };
}
