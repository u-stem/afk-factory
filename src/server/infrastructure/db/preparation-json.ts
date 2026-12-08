import { z } from "zod";

import {
  type ApprovedConfig,
  type ConfigDraft,
  FACTORY_EXCLUSION_RULES,
} from "@/server/domain/config-draft";
import {
  type PreparationNotice,
  PUBLISH_FAILURE_REASONS,
  VERIFICATION_PHASES,
  type VerificationRecord,
} from "@/server/domain/preparation-verification";
import type { SetupApproval, SetupNotice } from "@/server/domain/setup-run";

// リポジトリの準備(`repository_preparations`)と、初期設定の実行(`runs`)が、JSON の列を読み戻す形。
// DB には JSON の文字列で持つので、読み戻すときに確かめる。型は domain の値に結ぶ。

// 仕上げた案の形。型は domain の `ConfigDraft` に結ぶ。
const sourceSchema = z
  .object({ path: z.string(), key: z.string().nullable() })
  .nullable();
const commandSchema = z.object({
  run: z.string(),
  source: sourceSchema,
  reason: z.string(),
});
export const draftSchema: z.ZodType<ConfigDraft> = z.object({
  setup: z.array(commandSchema),
  checks: z.array(commandSchema.extend({ name: z.string() })),
  prTemplate: z.string().nullable(),
  protectedPaths: z.array(z.string()),
  excluded: z.array(
    z.discriminatedUnion("by", [
      z.object({ by: z.literal("agent"), run: z.string(), reason: z.string() }),
      z.object({
        by: z.literal("factory"),
        // 決まりを持たない古い案は、シェルの記号の決まりだけで外していた。
        rule: z.enum(FACTORY_EXCLUSION_RULES).default("shell_symbols"),
        run: z.string(),
        reason: z.string(),
      }),
    ]),
  ),
  removedChecks: z.array(z.string()),
  // 判断が要る点を持たない古い案は、点がないものとして読む。
  reviewPoints: z.array(z.string()).default([]),
  // `CLAUDE.md` の案を持たない古い案は、足さないものとして読む。
  claudeMd: z.string().nullable().default(null),
});

// 承認した設定。型は domain の `ApprovedConfig` に結ぶ。
export const approvalSchema: z.ZodType<ApprovedConfig> = z.object({
  setup: z.array(z.string()),
  checks: z.array(z.object({ name: z.string(), run: z.string() })),
  prTemplate: z.string().nullable(),
  protectedPaths: z.array(z.string()),
});

const phaseSchema = z.enum(VERIFICATION_PHASES);

// 確かめの記録。型は domain の `VerificationRecord` に結ぶ。
export const verificationSchema: z.ZodType<VerificationRecord> = z.object({
  commands: z.array(
    z.object({
      phase: phaseSchema,
      name: z.string().nullable(),
      run: z.string(),
      ok: z.boolean(),
    }),
  ),
  // `CLAUDE.md` の結果を持たない古い記録は、承認になかったものとして読む。
  claudeMd: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("added") }),
      z.object({ kind: z.literal("exists"), path: z.string() }),
      z.object({ kind: z.literal("ignored") }),
      z.object({ kind: z.literal("dropped") }),
      z.object({ kind: z.literal("none") }),
    ])
    .default({ kind: "none" }),
});

// 初期設定の実行も使う、知らせの3つの形。承認を待つ状態へ戻った理由である。
// 2つの知らせの型が、同じ形を持つので、ここに1つだけ置く。
const RETURN_NOTICE_SCHEMAS = [
  z.object({
    kind: z.literal("check_failed"),
    phase: phaseSchema,
    name: z.string().nullable(),
    run: z.string(),
    outputTail: z.string(),
  }),
  z.object({
    kind: z.literal("leftover"),
    phase: phaseSchema,
    paths: z.array(z.string()),
    truncated: z.boolean(),
  }),
  z.object({
    kind: z.literal("changed"),
    paths: z.array(z.string()),
    truncated: z.boolean(),
  }),
] as const;

// 知らせ。型は domain の `PreparationNotice` に結ぶ。
export const noticeSchema: z.ZodType<PreparationNotice> = z.discriminatedUnion(
  "kind",
  [
    ...RETURN_NOTICE_SCHEMAS,
    z.object({ kind: z.literal("interrupted") }),
    z.object({ kind: z.literal("unsynced") }),
    z.object({
      kind: z.literal("publish_failed"),
      reason: z.enum(PUBLISH_FAILURE_REASONS),
      detail: z.string().nullable(),
    }),
    z.object({ kind: z.literal("unexpected") }),
  ],
);

// 初期設定の実行の承認。承認した版と、承認した設定と、`CLAUDE.md` を足すか。型は domain の `SetupApproval` に結ぶ。
export const setupApprovalSchema: z.ZodType<SetupApproval> = z.object({
  version: z.number().int().min(0),
  config: approvalSchema,
  claudeMd: z.boolean(),
});

// 初期設定の実行の、承認を待つ一時停止へ戻った理由。型は domain の `SetupNotice` に結ぶ。
export const setupNoticeSchema: z.ZodType<SetupNotice> = z.discriminatedUnion(
  "kind",
  RETURN_NOTICE_SCHEMAS,
);
