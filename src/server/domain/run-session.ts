import { isOneOf } from "@/server/domain/is-one-of";
import type { RunLaunchPurpose } from "@/server/domain/launch-purpose";
import {
  CLAIM_CHECKING_LAUNCH,
  DRAWING_OVERVIEW_LAUNCH,
  type LaunchLabel,
  PRE_REVIEWING_LAUNCH,
  REFUTING_DESIGN_LAUNCH,
} from "@/server/domain/work-log";

/**
 * 実行が、主のセッションのほかに持つセッションの役割の値。
 *
 * `pre_review` は、PR を作る前に、新しいセッションで差分をレビューさせる起動である。
 * `requirements` は、実装の前に、新しいセッションで要件を書かせる起動である。
 * `design` は、実装の前に、新しいセッションで設計を書かせる起動である。
 * `design_refutation` は、書いた設計を、新しいセッションで反証させる起動である。
 * `design_overview` は、書いた設計を、道具を持たない新しいセッションで、承認する人が読む要点にまとめさせる起動である。
 * `claim_check` は、PR の本文の主張を、道具を持たない新しいセッションで、ファクトリーの記録と照らさせる起動である。
 * 値の SSOT は、この定数である。主のセッション(`runs.session_id`)には、役割を付けない。
 */
const SECONDARY_SESSION_ROLES = [
  "pre_review",
  "requirements",
  "design",
  "design_refutation",
  "design_overview",
  "claim_check",
] as const;

/** 実行が、主のセッションのほかに持つセッションの役割。 */
export type SecondarySessionRole = (typeof SECONDARY_SESSION_ROLES)[number];

// 要件と設計の起動の名前は、実行の段階(`defining_requirements`、`designing`)と同じである。それぞれ、その段階の中だけで起動する。
const LAUNCH_LABELS = {
  pre_review: PRE_REVIEWING_LAUNCH,
  requirements: "defining_requirements",
  design: "designing",
  design_refutation: REFUTING_DESIGN_LAUNCH,
  design_overview: DRAWING_OVERVIEW_LAUNCH,
  claim_check: CLAIM_CHECKING_LAUNCH,
} as const satisfies Record<SecondarySessionRole, LaunchLabel>;

/**
 * 役割を持つセッションの起動に付ける、起動の名前。作業ログで、主のセッションの起動と見分けるため。
 *
 * @param role セッションの役割。
 */
export function launchLabelOfRole(role: SecondarySessionRole): LaunchLabel {
  return LAUNCH_LABELS[role];
}

// 役割を持つセッションの起動の目的。役割の中の起動は、読む起動も、文書や報告を書く起動も、同じ目的で動く。
const LAUNCH_PURPOSES = {
  pre_review: "review",
  requirements: "plan",
  design: "plan",
  design_refutation: "review",
  design_overview: "plan",
  claim_check: "review",
} as const satisfies Record<SecondarySessionRole, RunLaunchPurpose>;

/**
 * 役割を持つセッションの起動の目的。モデルと effort を選ぶ単位である。
 *
 * 役割を足すと、目的を決めるまで型検査が通らない。
 *
 * @param role セッションの役割。
 */
export function launchPurposeOfRole(
  role: SecondarySessionRole,
): RunLaunchPurpose {
  return LAUNCH_PURPOSES[role];
}

/**
 * 値が `SecondarySessionRole` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isSecondarySessionRole(
  value: string,
): value is SecondarySessionRole {
  return isOneOf(SECONDARY_SESSION_ROLES, value);
}
