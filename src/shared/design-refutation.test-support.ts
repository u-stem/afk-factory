import type { DesignRefutationView } from "@/shared/design-refutation-text";

/**
 * 設計の反証の見本。直さなかった MUST と、直した NITS と、受け取らなかった反論を1件ずつ持つ。
 *
 * 文には、エージェントが書いた文と分かる印(`MARK-`)を付ける。文を外した出力に、残っていないことを確かめられるようにするため。
 */
export const REFUTATION_SAMPLE: DesignRefutationView = {
  outcome: "refuted",
  reason: null,
  objections: [
    {
      label: "must",
      about: "approach",
      title: "MARK-must-title",
      body: "MARK-must-body",
      evidence: [
        { kind: "code", path: "src/MARK-list.ts", line: 12 },
        { kind: "criterion", number: 3 },
      ],
      answer: { status: "declined", reason: "MARK-must-reason" },
    },
    {
      label: "nits",
      about: "test",
      title: "MARK-nits-title",
      body: "MARK-nits-body",
      evidence: [{ kind: "constraint", number: 2 }],
      answer: { status: "fixed", reason: "MARK-nits-reason" },
    },
  ],
  dropped: [
    {
      label: "imo",
      title: "MARK-dropped-title",
      reason: "evidence_not_found",
    },
  ],
  answerStop: null,
  costUsd: 0.9,
  activeMs: 2000,
};
