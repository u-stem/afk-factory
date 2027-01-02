import {
  createContext,
  type ReactNode,
  use,
  useLayoutEffect,
  useState,
} from "react";

/** 人が決める節が、下に浮かせるよう頼むボタン。 */
export type FloatingDecision = {
  readonly label: string;
  /** 押したときに呼ぶ。閉じた後にフォーカスを戻せるよう、押したボタンを渡す。 */
  readonly onPress: (button: HTMLElement) => void;
  /** 承認を送っていて、待ちが少し続いたか。 */
  readonly pending: boolean;
};

// 頼まれたボタンと、頼む関数を分けて配る。頼む関数は変わらないので、頼む側の長い文書は描き直されない。
const FloatingDecisionContext = createContext<FloatingDecision | null>(null);
const FloatDecisionContext = createContext<
  (decision: FloatingDecision | null) => void
>(() => undefined);

/**
 * 決めるためのボタンを、節(`PhoneDecision`)から、下に浮かせる並び(`DetailPhoneActions`)へ渡す。両方を包むように置く。
 *
 * 並びが1つのボタンとして描くのは、隣の「i」と一緒に動かし、2段に重ねないためである。
 */
export function FloatingDecisionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [decision, setDecision] = useState<FloatingDecision | null>(null);
  return (
    <FloatDecisionContext value={setDecision}>
      <FloatingDecisionContext value={decision}>
        {children}
      </FloatingDecisionContext>
    </FloatDecisionContext>
  );
}

/**
 * 下に浮かせるよう頼まれている、決めるためのボタンを返す。
 *
 * @returns 頼まれたボタン。なければ null。
 */
export function useFloatingDecision(): FloatingDecision | null {
  return use(FloatingDecisionContext);
}

/**
 * 決めるためのボタンを、下に浮かせるよう頼む。部品が外れると、取り下げる。
 *
 * @param floats 浮かせるか。
 * @param decision 浮かせるボタン。`onPress` には、描いても変わらない関数を渡す。
 */
export function useFloatDecision(
  floats: boolean,
  { label, onPress, pending }: FloatingDecision,
): void {
  const float = use(FloatDecisionContext);
  useLayoutEffect(() => {
    if (!floats) return;
    float({ label, onPress, pending });
    return () => float(null);
  }, [float, floats, label, onPress, pending]);
}
