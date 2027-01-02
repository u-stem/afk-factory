import type { Metrics } from "@/shared/api-types";

/** 作業の失敗か停止の、理由ごとの件数の見本。何も数えていない形から、決めたいものだけを替える。 */
export function stopReasonCounts(
  overrides: Partial<Metrics["stopReasons"]["counts"]> = {},
): Metrics["stopReasons"]["counts"] {
  return {
    setup_failed: 0,
    checks_failed: 0,
    missing_trailer: 0,
    no_commits: 0,
    time_exceeded: 0,
    budget_exceeded: 0,
    extension_mismatch: 0,
    codex_unsupported: 0,
    agent_error: 0,
    leak_found: 0,
    leak_scan_failed: 0,
    publish_failed: 0,
    worktree_missing: 0,
    config_exists: 0,
    branch_diverged: 0,
    head_changed: 0,
    no_result: 0,
    no_requirements: 0,
    no_design: 0,
    conflict_unsupported: 0,
    conflict_unresolved: 0,
    review_state_unsafe: 0,
    sandbox_failed: 0,
    services_failed: 0,
    change_unneeded: 0,
    paused_without_failure: 0,
    unrecorded: 0,
    ...overrides,
  };
}
