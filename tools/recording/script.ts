/**
 * 録画の操作の台本を読む。形の説明は docs/development/preview.md の「操作を録画する」にある。
 */

import type { Page } from "@playwright/test";
import { z } from "zod";

/** 台本の操作。`url` は、見本の基準の URL で、末尾に `/` を付けない。 */
type Play = (given: { readonly page: Page; readonly url: string }) => unknown;

const scriptSchema = z.object({
  default: z.custom<Play>(
    (value) => typeof value === "function",
    "must be a function",
  ),
  path: z.string().startsWith("/").default("/"),
});

/** 読んだ台本。`path` は、録り始める前に開く画面である。 */
export type RecordingScript = z.infer<typeof scriptSchema>;

/**
 * 台本を読み込み、形を確かめる。
 *
 * @param file 台本の絶対パス。
 * @returns 読んだ台本。
 * @throws 読み込めないか、形が合わないとき。
 */
export async function loadScript(file: string): Promise<RecordingScript> {
  const module: unknown = await import(file);
  const parsed = scriptSchema.safeParse(module);
  if (!parsed.success) {
    throw new Error(
      `The recording script is not valid:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}
