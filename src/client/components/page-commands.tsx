import type { LucideIcon } from "lucide-react";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
  useLayoutEffect,
  useState,
} from "react";

/** 画面がコマンドパレットに足すコマンド。 */
type PageCommand = {
  /** グループの中で、コマンドを見分ける値。 */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** 表示の文字に加えて、絞り込みに使う語。 */
  readonly keywords: readonly string[];
  /**
   * 選ぶと、コマンドが自分でフォーカスを移すか。移すなら、パレットは閉じた後にフォーカスを戻さない。
   *
   * 例: ダイアログを開くと、ダイアログが最初の欄へフォーカスを移す。欄へ移すコマンドは、その欄へ移す。
   * 戻すと、コマンドが移したフォーカスとぶつかる。
   */
  readonly movesFocus?: boolean;
  /**
   * 選ばれたときに動かす関数。パレットを閉じてから呼ぶ。
   *
   * Promise を返すと、パレットは解決するまで、閉じた後のフォーカスを決めずに待つ。
   * 画面を移ることのあるコマンドは、移り終えるか、移らないと決まってから解決する Promise を返す。
   * 待たないと、移る前に一度、開く前の要素へフォーカスを戻してしまう。
   */
  readonly onSelect: () => Promise<void> | void;
};

/** 画面がコマンドパレットに足す、見出し付きのコマンドの組。 */
export type PageCommandGroup = {
  readonly heading: string;
  readonly commands: readonly PageCommand[];
};

// 組と、それを変える関数を分けて配る。変える関数は変わらないので、画面の側が描き直されない。
const PageCommandsContext = createContext<PageCommandGroup | undefined>(
  undefined,
);
const SetPageCommandsContext = createContext<
  Dispatch<SetStateAction<PageCommandGroup | undefined>>
>(() => undefined);

/**
 * 画面のコマンドを、画面からコマンドパレットへ渡す。アプリの枠が、画面とパレットの両方を包むように置く。
 *
 * パレットは機能を import できないので、画面が `Page` の `commands` で渡したものを、ここで受け渡す。
 */
export function PageCommandsProvider({ children }: { children: ReactNode }) {
  const [group, setGroup] = useState<PageCommandGroup | undefined>(undefined);

  return (
    <SetPageCommandsContext value={setGroup}>
      <PageCommandsContext value={group}>{children}</PageCommandsContext>
    </SetPageCommandsContext>
  );
}

/**
 * 今の画面がコマンドパレットに足すコマンドを返す。
 *
 * @returns コマンドの組。今の画面が渡していなければ undefined。
 */
export function usePageCommands(): PageCommandGroup | undefined {
  return useContext(PageCommandsContext);
}

/**
 * 画面のコマンドを、コマンドパレットに渡す。画面が外れると、取り下げる。
 *
 * @param group 渡すコマンドの組。undefined なら何も渡さない。描くたびに作り直すと渡し直すので、`useMemo` で保つこと。
 */
export function useProvidePageCommands(
  group: PageCommandGroup | undefined,
): void {
  const setGroup = useContext(SetPageCommandsContext);
  // パレットを開いたときに、前の画面のコマンドが一瞬でも出ないよう、描画の前に渡す。
  useLayoutEffect(() => {
    if (group === undefined) return;
    setGroup(group);
    // 自分が渡した組のときだけ取り下げる。別の画面が後から渡していたら、その組を残す。
    return () =>
      setGroup((current) => (current === group ? undefined : current));
  }, [group, setGroup]);
}
