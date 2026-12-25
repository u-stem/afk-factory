import type { FailureRecordInput } from "@/server/domain/metrics-failures";

/** 端のない期間に、内部エラーと起動の記録を一度も始めていないときの、計算の材料。 */
export const NO_FAILURE_RECORDS: FailureRecordInput = {
  period: { since: null, until: null },
  internalErrors: { recordedSince: null, counts: [] },
  unexpectedStops: { recordedSince: null, count: 0 },
};
