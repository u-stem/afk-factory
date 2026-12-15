/** フォーカスを移せる要素。 */
type Focusable = { focus(): void };

/** 流れの欄の箱。チェックボックスを探せる要素である。 */
type PatternGroup = Focusable & {
  querySelector(selector: string): Focusable | null;
};

/**
 * 流れの欄へフォーカスを移す。エラーのある最初の欄が、流れの欄のときに使う。
 *
 * 最初のチェックボックスへ移す。選べない種別のように、チェックボックスがなければ、箱へ移す。
 * 箱は、誤りの文を `aria-describedby` で持つので、フォーカスが着けば、誤りが読まれる。
 *
 * @param group 流れの欄の箱。描いていなければ null で、何もしない。
 */
export function focusPatternField(group: PatternGroup | null): void {
  const checkbox = group?.querySelector('[role="checkbox"]');
  (checkbox ?? group)?.focus();
}
