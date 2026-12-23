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

/** 図を置く場所。図を描く部品が渡されていなければ、元の文字を出す。 */
export function DiagramSlot({ source, fallback }: DiagramProps) {
  const Diagram = use(DiagramContext);
  return Diagram === null ? (
    fallback
  ) : (
    <Diagram source={source} fallback={fallback} />
  );
}
