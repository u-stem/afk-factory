import { z } from "zod";

import { OVERVIEW_QUESTIONS_MAX } from "@/server/domain/design-overview";
import { MOCKUP_REDO_LIMITS } from "@/server/domain/mockup-revision";
import { CLOSE_REASONS } from "@/server/domain/run";
import {
  SCREENSHOT_LIMITS,
  SCREENSHOT_WIDTHS,
} from "@/server/domain/screenshots";
import { GATE_ANSWER_MAX_LENGTH } from "@/server/presentation/request-limits";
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

// 画面が見せた文書の指紋。SHA-256 の16進だけを受ける。MCP の入口も、同じ形で受ける。
export const documentDigest = z.string().regex(/^[0-9a-f]{64}$/);

// 「この要件で進める」の本文。画面が見せた要件の指紋を送る。余計な項目を持つ本文は断る。
export const gateApprovalBody = z.strictObject({ digest: documentDigest });

// 「要件をやり直す」「設計をやり直す」の本文。画面が見せた文書の指紋と、人の注文を送る。注文は、形だけを見る。空か、上限を超えるかは domain が見る。余計な項目を持つ本文は断る。
export const gateRedoBody = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  note: z.string(),
});

const { places, placeText, placeHtml } = MOCKUP_REDO_LIMITS;

// 長さの上限のある文。長さは、画面が切るときと同じく、コードポイントの数で数える。
export const textWithin = (max: number) =>
  z.string().refine((text) => Array.from(text).length <= max);

// 「この設計で進める」の本文。画面が見せた設計の指紋を送る。
// 要件の承認がまだない設計の確認では、画面が一緒に見せた要件の指紋も送る。
// 要点の問いに人が選んだ答えは、問いの位置と一緒に送る。答えていない問いは送らない。余計な項目を持つ本文は断る。
export const designApprovalBody = z.strictObject({
  digest: documentDigest,
  requirementsDigest: documentDigest.optional(),
  answers: z
    .array(
      z.strictObject({
        question: z.int().nonnegative(),
        answer: textWithin(GATE_ANSWER_MAX_LENGTH),
      }),
    )
    .max(OVERVIEW_QUESTIONS_MAX)
    .optional(),
});

// 見本の要素の名前。SVG の要素は、大文字も含む。
const elementName = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/);

// 「モックアップを直す」の本文。画面が見せた設計の指紋、人の注文、注文が指す見本の場所を送る。注文は、設計のやり直しと同じく、形だけを見る。余計な項目を持つ本文は断る。
export const mockupRedoBody = z.strictObject({
  digest: documentDigest,
  note: z.string(),
  places: z
    .array(
      z.strictObject({
        number: z.int().positive(),
        label: textWithin(placeText),
        heading: textWithin(placeText).nullable(),
        tag: elementName,
        nth: z.int().positive(),
        html: textWithin(placeHtml),
      }),
    )
    .max(places)
    // 注文は場所を番号で指すので、同じ番号が2つあると、どちらか分からない。
    .refine(
      (all) => new Set(all.map(({ number }) => number)).size === all.length,
    ),
});

// 実行の値を変える本文。今変えられるのは、PR を閉じた理由だけである。値は domain の一覧から作る。余計な項目を持つ本文は断る。
export const runChangeBody = z.strictObject({
  closeReason: z.enum(CLOSE_REASONS),
});
