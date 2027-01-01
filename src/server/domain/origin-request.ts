import {
  answersEntryQuestion,
  type ChangeRequest,
  type ChangeRequestEntryKind,
  type ChangeRequestReply,
  entryLocation,
} from "@/server/domain/change-request";
import type { Design } from "@/server/domain/design";
import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { RunScreenshots } from "@/server/domain/screenshots";

/** 人が出した修正依頼の1件。 */
export type HumanRequest = {
  /** 依頼の出どころ。画面から打った文はファクトリーの中にだけあり、GitHub のコメントは公開済みである。 */
  readonly kind: ChangeRequestEntryKind;
  readonly body: string;
  /** GitHub のコメントを付けた場所(`ファイル:行`)。場所のない依頼は null。 */
  readonly location: string | null;
  /**
   * ほかの人が書いたコメントのあるスレッドへの返信か。
   * 真のとき、場所は、スレッドを始めた人が選んだものなので、依頼した人が選んだとは限らない。
   */
  readonly inForeignThread: boolean;
  readonly requestedAt: Date;
  /** 修正の実行が返した答え。本文は、エージェントが書いた、信頼しない文である。答えがなければ null。 */
  readonly answer: Pick<ChangeRequestReply, "kind" | "body"> | null;
};

/** レビューが変更を照らす設計。 */
export type ReviewDesign = {
  readonly design: Design;
  /** 変更に当てはまる、設計の節の種類。 */
  readonly sections: readonly DesignSectionKind[];
  /** 設計で分けた親の、全体の設計か。 */
  readonly shared: boolean;
  /** 変更に当てはまる画面のモックアップを持つ、設計を書いた実行の ID。見本がないか、変更が「画面と出力」の節を受け持たなければ、持たない。 */
  readonly mockupRunId?: string;
};

/** ファクトリーが作った PR の、元の依頼。どの文も、信頼しないデータである。 */
export type OriginRequest = {
  readonly title: string;
  readonly description: string;
  /** 人が承認した要件の、受け入れ条件。承認した要件がなければ空。 */
  readonly acceptanceCriteria: readonly string[];
  /** 人が承認した要件の、守る条件。なければ空。 */
  readonly constraints: readonly string[];
  /** 条件に、設計で分けた親から引き継いだものがあるか。省くと、ない。 */
  readonly inherited?: boolean;
  /** 人が承認した要件の、やらないこと。なければ空。 */
  readonly outOfScope: readonly string[];
  /** 人が承認した要件の、要約。なければ空。 */
  readonly summary: string;
  /** 人が承認した要件の、決まっていない点。なければ空。 */
  readonly openQuestions: readonly string[];
  /** PR の前に書いた設計。なければ null。 */
  readonly design: ReviewDesign | null;
  /** 人が出した修正依頼。新しい順。 */
  readonly requests: readonly HumanRequest[];
  /** PR を作る直前に、変えた画面を撮った記録。省くと、ない。 */
  readonly screenshots?: RunScreenshots | undefined;
};

/**
 * 修正依頼から、レビューに渡す、人が書いた中身を、新しい順に選ぶ。
 *
 * 取り下げた依頼は除く。
 * 失敗した実行の依頼から持ち越した GitHub のコメントは、同じコメントが2つ以上の依頼に並ぶので、いちばん新しい依頼のものだけを残す。
 *
 * @param requests 1つの PR への修正依頼。新しい順。
 * @returns 人が書いた中身。新しい順。
 */
export function humanRequestsOf(
  requests: readonly ChangeRequest[],
): readonly HumanRequest[] {
  const seen = new Set<string>();
  return requests
    .filter((request) => request.withdrawnAt === null)
    .flatMap(({ entries, requestedAt }) =>
      entries
        .filter(({ kind }) => answersEntryQuestion("isHandedToReview", kind))
        .toReversed()
        .map((entry) => ({ entry, requestedAt })),
    )
    .filter(({ entry: { github } }) => {
      if (github === null) return true;
      if (seen.has(github.nodeId)) return false;
      seen.add(github.nodeId);
      return true;
    })
    .map(({ entry, requestedAt }) => ({
      kind: entry.kind,
      body: entry.body,
      location:
        entry.github === null ? null : (entryLocation(entry.github) ?? null),
      inForeignThread: entry.github?.inForeignThread === true,
      requestedAt,
      answer:
        entry.reply === null
          ? null
          : { kind: entry.reply.kind, body: entry.reply.body },
    }));
}
