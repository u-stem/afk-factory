import { z } from "zod";

import type {
  RepoConfigIssue,
  RepoConfigProblem,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import {
  CHECK_KINDS,
  needsDocker,
  REPO_REQUIREMENTS,
  WORKFLOW_CHANGES,
} from "@/server/domain/config-rules";
import { MAX_REPORTED_ISSUES } from "@/server/domain/reported-issues";
import { SCHEDULED_CHECK_LIMITS } from "@/server/domain/scheduled-check";

// 空のコマンドは流しても意味がないので、すべて1文字以上にする。
const command = z.string().min(1);

// 流し方は名前で登録と結ぶので、重なりを断る。誤りの場所は、後に出たほうにする。
const scheduledChecks = z
  .array(
    z.object({
      name: command.max(SCHEDULED_CHECK_LIMITS.name),
      run: command.max(SCHEDULED_CHECK_LIMITS.run),
      prompt: command.max(SCHEDULED_CHECK_LIMITS.prompt),
    }),
  )
  .superRefine((checks, context) => {
    const names = new Set<string>();
    for (const [index, { name }] of checks.entries()) {
      if (names.has(name)) {
        context.addIssue({
          code: "custom",
          path: [index, "name"],
          message: "duplicate name",
        });
      }
      names.add(name);
    }
  });

/** `.afktory/config.json` の形。設定のファイルの読み方の SSOT。 */
const repoConfigSchema = z
  .object({
    // `mutation` と同じく、省略だけを許す。
    requires: z.array(z.enum(REPO_REQUIREMENTS)).optional(),
    services: z.array(command).optional(),
    setup: z.array(command).default([]),
    checks: z
      .array(
        z.object({
          name: command,
          run: command,
          kind: z.enum(CHECK_KINDS).optional(),
        }),
      )
      .min(1),
    // 省略だけを許す。`null` は、書き間違いとして断る。
    mutation: z.object({ run: command }).optional(),
    // `mutation` と同じく、省略だけを許す。
    recording: z
      .object({
        run: command,
        screenshots: z.boolean().optional(),
        comment: z.boolean().optional(),
      })
      .optional(),
    prTemplate: command.nullish().transform((path) => path ?? null),
    // 空の glob はどのパスにも合わないので、書き間違いとして断る。
    protectedPaths: z.array(z.string().min(1)).default([]),
    workflowChanges: z.enum(WORKFLOW_CHANGES).default("hold"),
    // `mutation` と同じく、省略だけを許す。
    scheduledChecks: scheduledChecks.optional(),
  })
  // サービスは、VM の中の Docker で動かす。Mac では動かさない。
  .refine((config) => config.services === undefined || needsDocker(config), {
    path: ["services"],
  });

// 読んだ JSON の中で、場所をたどって値があるかを見る。zod の `input` は、既定では付かないので頼らない。
function hasValueAt(json: unknown, path: readonly PropertyKey[]): boolean {
  let current = json;
  for (const key of path) {
    // zod は配列かオブジェクトの中だけをたどるので、ここへプリミティブは来ない。`Object()` は型を `object` に絞るために使う。
    const parent = Object(current);
    if (!Object.hasOwn(parent, key)) return false;
    current = Reflect.get(parent, key);
  }
  return true;
}

// zod の誤りを、値の中身を持たない3つの種類にまとめる。
function problemOf(issue: z.core.$ZodIssue, json: unknown): RepoConfigProblem {
  if (!hasValueAt(json, issue.path)) return "missing";
  if (
    issue.code === "too_small" &&
    (issue.origin === "array" || issue.origin === "string")
  ) {
    return "empty";
  }
  return "invalid";
}

/**
 * `.afktory/config.json` の文面を読む。
 *
 * @param text ファイルの中身。ファイルがなければ undefined。
 * @returns ファイルがなければ `missing`。JSON でないか形が合わなければ、誤りの場所(出た順に `MAX_REPORTED_ISSUES` 件まで)と、上限を超えた件数を添えた `invalid`。読めれば、既定値を埋めた設定を添えた `present`。
 */
export function parseRepoConfig(text: string | undefined): RepoConfigRead {
  if (text === undefined) return { kind: "missing" };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return {
      kind: "invalid",
      issues: { items: [{ kind: "json" }], omitted: 0 },
    };
  }
  const parsed = repoConfigSchema.safeParse(json);
  if (parsed.success) return { kind: "present", config: parsed.data };
  // 中身の値(zod の `message` や受け取った値)は持たない。リポジトリが書いた文を画面とログへ出さないため。
  const found = parsed.error.issues;
  const items = found
    .slice(0, MAX_REPORTED_ISSUES)
    .map((issue): RepoConfigIssue => ({
      kind: "shape",
      path: issue.path.map(String).join("."),
      problem: problemOf(issue, json),
    }));
  return {
    kind: "invalid",
    issues: { items, omitted: found.length - items.length },
  };
}
