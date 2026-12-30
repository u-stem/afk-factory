import { type ComponentType, createContext, use } from "react";

type BackClosesProps = {
  /** 面が開いているか。 */
  open: boolean;
  /** 面を閉じる関数。 */
  onClose: () => void;
};

const BackClosesContext = createContext<ComponentType<BackClosesProps> | null>(
  null,
);

/** スマホの「戻る」で面を閉じる部品(`BackCloses`)を、面の部品へ渡す。アプリの最上位で1度だけ置く。 */
export const BackClosesProvider = BackClosesContext.Provider;

/**
 * スマホの「戻る」で、開いている面を閉じる。`ui/` の面の部品が置く。
 *
 * 部品は、履歴と画面の幅を読むので、ここでは読み込まずに受け取る。受け取っていなければ(画面のない試験など)、何もしない。
 */
export function BackClosesSlot(props: BackClosesProps) {
  const BackCloses = use(BackClosesContext);
  return BackCloses === null ? null : <BackCloses {...props} />;
}
