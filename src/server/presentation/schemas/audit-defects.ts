import { z } from "zod";

import { AUDIT_PROPOSAL_TREATMENTS } from "@/server/domain/audit-proposal";

// 不具合の番号。形は、提案の番号(`auditProposalPath`)と同じである。
export { auditProposalPath as auditDefectPath } from "@/server/presentation/schemas/audit-proposals";

// 不具合の扱いを選ぶ本文。扱いの語は、提案と同じである。余計な項目を持つ本文は断る。
export const auditDefectTreatmentBody = z.strictObject({
  treatment: z.enum(AUDIT_PROPOSAL_TREATMENTS),
});
