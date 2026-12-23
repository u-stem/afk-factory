import { type ComponentType, createContext, type ReactNode, use } from "react";

type DiagramProps = {
  /** Mermaid の文。 */
  readonly source: string;
  /** 図を描けないときに出す、元の文字。 */
  readonly fallback: ReactNode;
};

const DiagramContext = createContext<ComponentType<DiagramProps> | null>(null);

/**
 * 図を描く部品を、下の Markdown の本文に渡す。アプリの根に1つ置く。
 *
 * 本文の部品は、図を描く部品を import しない。本文は、スレッドも画面の幅も要らない、文字だけの場所(テストなど)でも描けるようにするため。
 */
export const DiagramProvider = DiagramContext.Provider;

/**
 * 下の Markdown の本文の図を、描かずに元の文字のまま出す。
 *
 * 少しずつ届く本文に使う。書きかけの図は、描けるときと描けないときが入れ替わり、図と文字がちらつくため。
 * `paused` を替えても、本文の部品は作り直されない。
 */
export function DiagramPause({
  paused,
  children,
}: {
  paused: boolean;
  children: ReactNode;
}) {
  const Diagram = use(DiagramContext);
  return (
    <DiagramProvider value={paused ? null : Diagram}>
      {children}
    </DiagramProvider>
  );
}

/** 図を置く場所。図を描く部品が渡されていなければ、元の文字を出す。 */
export function DiagramSlot({ source, fallback }: DiagramProps) {
  const Diagram = use(DiagramContext);
  return Diagram === null ? (
    fallback
  ) : (
    <Diagram source={source} fallback={fallback} />
  );
}
