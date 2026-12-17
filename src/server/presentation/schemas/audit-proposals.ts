import { z } from "zod";

import { AUDIT_PROPOSAL_TREATMENTS } from "@/server/domain/audit-proposal";

// 監査の改善の案の番号。1 から振る通し番号で、10 進の数字だけを受ける。桁は、数として正確に読める範囲に収める。
export const auditProposalPath = z.object({
  number: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
});

// 改善の案の扱いを選ぶ本文。余計な項目を持つ本文は断る。
export const auditProposalTreatmentBody = z.strictObject({
  treatment: z.enum(AUDIT_PROPOSAL_TREATMENTS),
});
