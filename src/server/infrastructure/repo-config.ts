import { z } from "zod";

// 空のコマンドは流しても意味がないので、すべて1文字以上にする。
const command = z.string().min(1);

const repoConfigSchema = z.object({
  setup: z.array(command).default([]),
  checks: z.array(z.object({ name: command, run: command })).min(1),
  prTemplate: command.nullish().transform((path) => path ?? null),
});

/** `.afk-factory/config.json` の中身。 */
export type RepoConfig = z.infer<typeof repoConfigSchema>;

/**
 * `.afk-factory/config.json` の文面を読む。
 *
 * @param text ファイルの中身。ファイルがなければ undefined。
 * @returns 読めた設定。ファイルがない、JSON でない、形が合わないときは undefined。
 */
export function parseRepoConfig(
  text: string | undefined,
): RepoConfig | undefined {
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = repoConfigSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}
