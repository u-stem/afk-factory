import type { DesignOverview } from "@/server/domain/design-overview";

/** 結論と理由と変わるものだけを持つ、設計の要点の見本。 */
export const PLAIN_OVERVIEW = {
  headline: "It retries by itself",
  reason: "It stops at night",
  irreversible: [],
  change: { text: "Now it stops. After this it retries", figure: null },
  cautions: [],
  rollback: null,
  questions: [],
  yourTurn: [],
  notDoing: [],
  alternatives: [],
} as const satisfies DesignOverview;
