// `arm.ts` と、別のプロセスで動く `arm-child.ts` の間の、頼みと答えの形。

import { z } from "zod";

import {
  FINDING_DEPTHS,
  FINDING_LABELS,
} from "@/server/domain/pull-request-review";

export const armRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("prompts"),
    reviews: z.array(
      z.object({
        title: z.string(),
        description: z.string(),
        patchPath: z.string(),
        headSha: z.string(),
      }),
    ),
    verifiedChecks: z.array(z.object({ name: z.string() })),
    nonce: z.string(),
  }),
  z.object({
    kind: z.literal("report"),
    value: z.unknown(),
    headSha: z.string(),
  }),
]);

/** 子への頼み。 */
export type ArmRequest = z.infer<typeof armRequestSchema>;

/** 指示文の答え。`reports` は、初回と頼み直しの順である。 */
export const promptsAnswerSchema = z.object({
  reviews: z.array(z.string().min(1)),
  reports: z.tuple([z.string().min(1), z.string().min(1)]),
});

/** 1件の指摘。結果のファイルにも、この形で残す。 */
export const findingSchema = z.object({
  path: z.string().nullable(),
  line: z.number().nullable(),
  label: z.enum(FINDING_LABELS),
  // 深さを持たない前のコミットのコードとも比べられるように、なければ null とする。
  depth: z.enum(FINDING_DEPTHS).nullable().default(null),
  title: z.string(),
  body: z.string(),
  checked: z.array(z.string()),
});

/** レビューの指摘。 */
export type Finding = z.infer<typeof findingSchema>;

/** 報告の答え。決まった形でなければ、`findings` は null である。 */
export const reportAnswerSchema = z.object({
  findings: z.array(findingSchema).nullable(),
});
