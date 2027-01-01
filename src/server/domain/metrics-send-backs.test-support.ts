import type { SendBackInput } from "@/server/domain/metrics-send-backs";

/** 記録が1件もないときの、計算に使うもの。 */
export const EMPTY_SEND_BACK_INPUT: SendBackInput = {
  gateRedos: [],
  gateArrivals: { requirements: 0, design: 0 },
  changeRequestKinds: [],
  pullRequestRedos: [],
  pullRequestsInReview: 0,
};
