import { Component, type ReactNode } from "react";

type Props = {
  /** この値が変わると、代わりの表示をやめて、中身をもう一度描く。 */
  readonly resetKey: string;
  /** 中身を描けなかったときに出すもの。 */
  readonly fallback: ReactNode;
  /** 中身を描けず、代わりの表示に替えたときに、そのときの `resetKey` を渡して呼ぶ。枠の外が、中身を前提にした部品(目次など)を外すために使う。 */
  readonly onFail?: (resetKey: string) => void;
  readonly children: ReactNode;
};

type State = { readonly failed: boolean; readonly key: string };

/**
 * 中身の描画が例外で落ちたとき、画面全体ではなく、この枠だけを代わりの表示に替える。
 *
 * エージェントが書いた文の Markdown は、外部の入力で、深い入れ子などにより描画が落ちることがある。
 * 枠の外(上の帯の操作など)は、そのまま使える。
 * 落ちた枠は、`resetKey` が変わるまで、代わりの表示を出し続ける。読み直すたびに、落ちる描画をやり直さないため。
 */
export class RenderGuard extends Component<Props, State> {
  override state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onFail?.(this.props.resetKey);
  }

  static getDerivedStateFromProps(props: Props, state: State) {
    return props.resetKey === state.key
      ? null
      : { failed: false, key: props.resetKey };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
