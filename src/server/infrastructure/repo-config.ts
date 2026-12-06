import { z } from "zod";

import type {
  RepoConfigIssue,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";

/** 1回の読みで持つ、形の誤りの場所の上限。超えた分は捨てる。 */
const MAX_CONFIG_ISSUES = 5;

// 空のコマンドは流しても意味がないので、すべて1文字以上にする。
const command = z.string().min(1);

const repoConfigSchema = z.object({
  setup: z.array(command).default([]),
  checks: z.array(z.object({ name: command, run: command })).min(1),
  prTemplate: command.nullish().transform((path) => path ?? null),
  // 空の glob はどのパスにも合わないので、書き間違いとして断る。
  protectedPaths: z.array(z.string().min(1)).default([]),
});

/**
 * zod の誤りを、場所だけの一覧にする。
 *
 * 中身の値(zod の `message` や受け取った値)は持たない。リポジトリが書いた文を画面とログへ出さないため。
 *
 * @param issues zod が返した誤り。場所だけを読む。
 * @returns 同じ場所を1つにまとめ、出た順に並べ、`MAX_CONFIG_ISSUES` 件までに絞ったもの。
 */
export function shapeIssues(
  issues: readonly { readonly path: readonly PropertyKey[] }[],
): Extract<RepoConfigIssue, { kind: "shape" }>[] {
  const paths = new Set(issues.map((issue) => issue.path.join(".")));
  return [...paths]
    .slice(0, MAX_CONFIG_ISSUES)
    .map((path) => ({ kind: "shape", path }));
}

/**
 * `.afk-factory/config.json` の文面を読む。
 *
 * @param text ファイルの中身。ファイルがなければ undefined。
 * @returns ファイルがなければ `missing`。JSON でないか形が合わなければ、誤りの場所を添えた `invalid`。読めれば、既定値を埋めた設定を添えた `present`。
 */
export function parseRepoConfig(text: string | undefined): RepoConfigRead {
  if (text === undefined) return { kind: "missing" };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: "invalid", issues: [{ kind: "json" }] };
  }
  const parsed = repoConfigSchema.safeParse(json);
  if (parsed.success) return { kind: "present", config: parsed.data };
  return { kind: "invalid", issues: shapeIssues(parsed.error.issues) };
}
