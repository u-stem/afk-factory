import { z } from "zod";

/** 内容の並びのうち、文の項目の形。claude の出力も、MCP の結果も、この形である。 */
export const textPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

/**
 * 内容の並びの1項目から、文を読む。
 *
 * @param item 項目。
 * @returns 文の項目なら文。ほかの種類の項目なら null。
 */
export function textOfPart(item: unknown): string | null {
  const text = textPartSchema.safeParse(item);
  return text.success ? text.data.text : null;
}
