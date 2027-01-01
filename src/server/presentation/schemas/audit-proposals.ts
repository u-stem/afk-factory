import { z } from "zod";

// 監査の提案の番号。1 から振る通し番号で、10進の数字だけを受ける。桁は、数として正確に読める範囲に収める。
export const auditProposalPath = z.object({
  number: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
});
