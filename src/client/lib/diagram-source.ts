import type { HastNode } from "@/client/lib/phrase-breaks";
import { hastText } from "@/client/lib/phrase-breaks";

const DIAGRAM_CLASS = "language-mermaid";

/**
 * 囲みコードが図(`mermaid`)なら、図の文を返す。
 *
 * @param pre 囲みコードの `pre` の節。
 * @returns 図の文。図でないか、中身が空なら undefined。
 */
export function diagramSourceOf(pre: HastNode | undefined): string | undefined {
  const [code] = pre?.children ?? [];
  const names = code?.properties?.className;
  if (code === undefined || !Array.isArray(names)) return undefined;
  if (!names.includes(DIAGRAM_CLASS)) return undefined;
  const source = hastText(code).trim();
  return source === "" ? undefined : source;
}
