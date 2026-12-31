import type { DesignView } from "@/shared/gate-document-text";

/** 結論と理由と変わるものだけを持つ、設計の要点の見本。API が返す形である。 */
export const PLAIN_OVERVIEW: NonNullable<DesignView["overview"]> = {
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
};
