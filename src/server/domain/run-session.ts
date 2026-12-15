import {
  type LaunchLabel,
  PRE_REVIEWING_LAUNCH,
} from "@/server/domain/work-log";

/**
 * 実行が、主のセッションのほかに持つセッションの役割の値。
 *
 * `pre_review` は、PR を作る前に、新しいセッションで差分をレビューさせる起動である。
 * `requirements` は、実装の前に、新しいセッションで要件を書かせる起動である。
 * `design` は、実装の前に、新しいセッションで設計を書かせる起動である。
 * 値の SSOT は、この定数である。主のセッション(`runs.session_id`)には、役割を付けない。
 */
const SECONDARY_SESSION_ROLES = [
  "pre_review",
  "requirements",
  "design",
] as const;

/** 実行が、主のセッションのほかに持つセッションの役割。 */
export type SecondarySessionRole = (typeof SECONDARY_SESSION_ROLES)[number];

// 要件と設計の起動の名前は、実行の段階(`defining_requirements`、`designing`)と同じである。それぞれ、その段階の中だけで起動する。
const LAUNCH_LABELS = {
  pre_review: PRE_REVIEWING_LAUNCH,
  requirements: "defining_requirements",
  design: "designing",
} as const satisfies Record<SecondarySessionRole, LaunchLabel>;

/**
 * 役割を持つセッションの起動に付ける、起動の名前。作業ログで、主のセッションの起動と見分けるため。
 *
 * @param role セッションの役割。
 */
export function launchLabelOfRole(role: SecondarySessionRole): LaunchLabel {
  return LAUNCH_LABELS[role];
}

/**
 * 値が `SecondarySessionRole` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isSecondarySessionRole(
  value: string,
): value is SecondarySessionRole {
  return SECONDARY_SESSION_ROLES.some((role) => role === value);
}
