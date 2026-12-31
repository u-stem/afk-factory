import { z } from "zod";

import { CLOSE_REASONS } from "@/server/domain/run";
import {
  SCREENSHOT_LIMITS,
  SCREENSHOT_WIDTHS,
} from "@/server/domain/screenshots";
import { runPath } from "@/server/presentation/schemas/common";

// 撮った画像の1枚を指すパス。画面は、記録の並び順の番号で指す。名前は、エージェントが書いた文なので、受けない。
export const screenshotPath = runPath.extend({
  screen: z
    .string()
    .regex(/^[1-9]$/)
    .transform(Number)
    .pipe(z.number().max(SCREENSHOT_LIMITS.screens)),
  width: z.enum(SCREENSHOT_WIDTHS),
});

// 画面が見せたコミット。SHA-1 か SHA-256 の16進だけを受ける。
const commitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// 中身を読むファイルと、画面が見せたコミット。
export const ciFileQuery = z.object({
  path: z.string().min(1),
  head: commitSha,
});

// 「承認して進める」の本文。画面が見せたコミットを送る。余計な項目を持つ本文は断る。
export const pushApprovalBody = z.strictObject({ head: commitSha });

// 画面が見せた文書の指紋。SHA-256 の16進だけを受ける。
const documentDigest = z.string().regex(/^[0-9a-f]{64}$/);

// 「この要件で進める」の本文。画面が見せた要件の指紋を送る。余計な項目を持つ本文は断る。
export const gateApprovalBody = z.strictObject({ digest: documentDigest });

// 「この設計で進める」の本文。画面が見せた設計の指紋を送る。
// 要件の承認がまだない設計の確認では、画面が一緒に見せた要件の指紋も送る。余計な項目を持つ本文は断る。
export const designApprovalBody = z.strictObject({
  digest: documentDigest,
  requirementsDigest: documentDigest.optional(),
});

// 「要件をやり直す」「設計をやり直す」の本文。画面が見せた文書の指紋と、人の注文を送る。注文は、形だけを見る。空か、上限を超えるかは domain が見る。余計な項目を持つ本文は断る。
export const gateRedoBody = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  note: z.string(),
});

// 実行の値を変える本文。今変えられるのは、PR を閉じた理由だけである。値は domain の一覧から作る。余計な項目を持つ本文は断る。
export const runChangeBody = z.strictObject({
  closeReason: z.enum(CLOSE_REASONS),
});
