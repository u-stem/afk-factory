/** クリックのうち、ブラウザの既定(新しいタブで開くなど)に任せるかを決めるための値。 */
export type ClickModifiers = {
  readonly button: number;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
};

/**
 * 修飾キーなしの、主ボタンのクリックか。
 *
 * そうでないクリック(新しいタブで開く、など)は、ブラウザの既定に任せる。
 *
 * @param click クリックのボタンと修飾キーの状態。
 */
export function isPlainClick(click: ClickModifiers): boolean {
  return (
    click.button === 0 &&
    !click.metaKey &&
    !click.ctrlKey &&
    !click.shiftKey &&
    !click.altKey
  );
}
