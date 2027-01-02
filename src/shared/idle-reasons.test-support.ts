import type { StartIdleReason } from "@/server/application/start-state";

// サーバーの、着手しなかった理由の一覧。`Record` にして、理由を足したらここも足すよう、型検査で求める。
// 画面と CLI が、理由ごとに写しを持つもの(重さ、人の出番の鍵)を、サーバーと突き合わせるテストが使う。
const REASON_SET: Record<StartIdleReason, true> = {
  held: true,
  auto_run_off: true,
  busy: true,
  update_pending: true,
  not_logged_in: true,
  login_expired: true,
  codex_not_logged_in: true,
  gh_not_logged_in: true,
  leak_scanner_missing: true,
  review_backlog: true,
  usage_limited: true,
  usage_threshold: true,
  gh_missing: true,
  gh_timeout: true,
  gh_network: true,
  gh_rate_limited: true,
  gh_token_rejected: true,
  gh_unexpected: true,
  nothing_to_start: true,
};

function isReason(value: string): value is StartIdleReason {
  return value in REASON_SET;
}

/** サーバーの、着手しなかった理由のすべて。 */
export const IDLE_REASONS: readonly StartIdleReason[] =
  Object.keys(REASON_SET).filter(isReason);
