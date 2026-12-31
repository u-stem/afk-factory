/**
 * 録画の操作と、撮る画面の台本を読む。形の説明は docs/development/preview.md の「操作を録画する」と「画面を2つの幅で撮る」にある。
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

/** 撮る幅の呼び名。画像のファイル名にも使う。 */
export type ScreenWidth = "wide" | "narrow";

/** 撮る前に、画面の状態を開く操作。 */
type Open = (given: {
  readonly page: Page;
  readonly width: ScreenWidth;
}) => unknown;

/** 1つの台本で撮れる画面の数。 */
const MAX_SCREENS = 6;
const MAX_NAME_LENGTH = 40;

const screensSchema = z.object({
  screens: z
    .array(
      // 省けるキーの書き間違いを、違う状態の画像が残る前に断る。
      z.strictObject({
        name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
        path: z.string().startsWith("/"),
        open: z
          .custom<Open>(
            (value) => typeof value === "function",
            "must be a function",
          )
          .optional(),
        fullPage: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(MAX_SCREENS, `must have at most ${MAX_SCREENS} screens`)
    .superRefine((screens, context) => {
      const seen = new Set<string>();
      for (const [index, { name }] of screens.entries()) {
        if (seen.has(name)) {
          context.addIssue({
            code: "custom",
            path: [index, "name"],
            message: `"${name}" is used by more than one screen`,
          });
        }
        seen.add(name);
      }
    }),
});

/** 撮る画面。`fullPage` が偽なら、見えている範囲だけを撮る。 */
export type Screen = z.infer<typeof screensSchema>["screens"][number];

/**
 * 録画の台本を読み込み、形を確かめる。`screens` は見ない。
 *
 * @param file 台本の絶対パス。
 * @returns 読んだ台本。
 * @throws 読み込めないか、形が合わないとき。
 */
export function loadScript(file: string): Promise<RecordingScript> {
  return load(file, scriptSchema);
}

/**
 * 台本の `screens` を読み込み、形を確かめる。録画の操作(`default`)は、なくてもよい。
 *
 * @param file 台本の絶対パス。
 * @returns 撮る画面。台本に並んだ順である。
 * @throws 読み込めないか、形が合わないとき。画面が多すぎるときと、名前が重なるときも含む。
 */
export async function loadScreens(file: string): Promise<readonly Screen[]> {
  return (await load(file, screensSchema)).screens;
}

async function load<Schema extends z.ZodType>(
  file: string,
  schema: Schema,
): Promise<z.infer<Schema>> {
  const module: unknown = await import(file);
  const parsed = schema.safeParse(module);
  if (!parsed.success) {
    throw new Error(
      `The recording script is not valid:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}
