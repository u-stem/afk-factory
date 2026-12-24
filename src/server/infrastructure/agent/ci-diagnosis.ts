import { z } from "zod";

import type { CiDiagnosisFormat } from "@/server/application/ports/ci-diagnosis-format";
import { CI_JOB_LOG_COUNT_MAX } from "@/server/domain/ci-job-log";
import { CI_FAILURE_CAUSES } from "@/server/domain/ci-repair";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

const ciDiagnosisSchema = z.strictObject({
  jobs: z
    .array(
      z.strictObject({
        number: z.number().int().min(1).max(CI_JOB_LOG_COUNT_MAX),
        cause: z.enum(CI_FAILURE_CAUSES),
      }),
    )
    .max(CI_JOB_LOG_COUNT_MAX),
});

/**
 * 失敗したジョブごとに、番号と原因の組だけを答えさせる形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 文の欄を持たない。ログに書かれた指示にエージェントが従っても、答えに文を載せられないようにするため。
 */
export const CI_DIAGNOSIS_FORMAT: CiDiagnosisFormat = {
  jsonSchema: toAgentJsonSchema(ciDiagnosisSchema),
  parse: (value) => ciDiagnosisSchema.safeParse(value).data?.jobs,
};
