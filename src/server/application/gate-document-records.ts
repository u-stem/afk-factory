import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import {
  documentsFrom,
  documentsOf,
  type FlowPattern,
} from "@/server/domain/flow-pattern";
import {
  byDocument,
  documentApproved,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  type GateDocument,
  type GateRedo,
  type InFlow,
  mayRedo,
  redosSince,
} from "@/server/domain/gate-document";
import { workTreeOwnerId } from "@/server/domain/run";

/**
 * 実行の文書(要件か設計)を読む。
 *
 * 要件と設計は、型の違う別の表に持つ。承認に要る指紋と、承認した指紋だけを使う呼び出しは、この関数で、文書の名前から読む。
 *
 * @param deps 要件と設計の保存先。
 * @param document 文書の名前。
 * @param runId 実行の ID。
 * @returns 文書の指紋と、承認の指紋(`RunDesign` と `RunRequirements` の一部)。なければ undefined。
 */
export function findDocument(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
    readonly runRequirements: Pick<RunRequirementsRepository, "findByRun">;
  },
  document: GateDocument,
  runId: string,
):
  | {
      readonly digest: string;
      readonly approvedAt: Date | null;
      readonly approvedDigest: string | null;
    }
  | undefined {
  return byDocument(document, {
    requirements: () => deps.runRequirements.findByRun(runId),
    design: () => deps.runDesigns.findByRun(runId),
  });
}

/**
 * 文書のやり直しの保存先を、文書の名前から選ぶ。
 *
 * @param deps 要件と設計のやり直しの保存先。
 * @param document 文書の名前。
 */
export function redosOf<R extends Partial<GateRedoRepository>>(
  deps: { readonly designRedos: R; readonly requirementsRedos: R },
  document: GateDocument,
): R {
  return byDocument(document, {
    requirements: () => deps.requirementsRedos,
    design: () => deps.designRedos,
  });
}

/**
 * 実行が、どの文書のやり直しで足された実行かを答える。
 *
 * @param deps 要件と設計のやり直しの保存先。
 * @param runId 実行の ID。
 * @returns やり直す文書。やり直しで足された実行でなければ undefined。
 */
export function redoneDocumentOf(
  deps: {
    readonly designRedos: Pick<GateRedoRepository, "findByRun">;
    readonly requirementsRedos: Pick<GateRedoRepository, "findByRun">;
  },
  runId: string,
): GateDocument | undefined {
  return GATE_DOCUMENT_NAMES.find(
    (document) => redosOf(deps, document).findByRun(runId) !== undefined,
  );
}

/**
 * 流れの、いちばん新しい文書の指紋と承認を読む。
 *
 * 要件と設計は、型の違う別の表に持つ。呼び出しは、文書の名前から読む。
 * 流れは、同じ作業のフォルダを使う実行の連なりである。
 *
 * @param deps 要件と設計の保存先。
 * @param document 文書の名前。
 * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
 * @returns 文書の指紋と、承認の指紋(`RunDesign` と `RunRequirements` の一部)と、書いた実行の回(`InFlow`)。なければ undefined。
 */
export function findLatestDocument(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findLatestOfFlow">;
    readonly runRequirements: Pick<
      RunRequirementsRepository,
      "findLatestOfFlow"
    >;
  },
  document: GateDocument,
  ownerRunId: string,
):
  | {
      readonly digest: string;
      readonly attempt: number;
      readonly approvedAt: Date | null;
      readonly approvedDigest: string | null;
    }
  | undefined {
  return byDocument(document, {
    requirements: () => deps.runRequirements.findLatestOfFlow(ownerRunId),
    design: () => deps.runDesigns.findLatestOfFlow(ownerRunId),
  });
}

/**
 * 流れの、今の要件に合わせて書いた設計を返す。
 *
 * 流れのいちばん新しい設計が、いちばん新しい要件より古ければ、要件が書き直される前の設計である。
 * 新旧は、書いた実行の回(`InFlow`)で決める。同じ実行が書いた要件と設計は、同じ回で、設計が今のものである。
 * 古い要件に合わせた設計に、黙って従わないよう、ないものとして扱う。要件を書き直した実行が、設計を書き直すまでの間と、書く前に失敗したときが、これに当たる。
 * 要件の段階を通らないパターンには、要件がないので、いちばん新しい設計をそのまま返す。
 *
 * @param deps 要件と設計の保存先。
 * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
 */
export function findCurrentDesignOfFlow(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findLatestOfFlow">;
    readonly runRequirements: Pick<
      RunRequirementsRepository,
      "findLatestOfFlow"
    >;
  },
  ownerRunId: string,
): ReturnType<RunDesignRepository["findLatestOfFlow"]> {
  const design = deps.runDesigns.findLatestOfFlow(ownerRunId);
  const requirements = deps.runRequirements.findLatestOfFlow(ownerRunId);
  return design !== undefined &&
    requirements !== undefined &&
    requirements.attempt > design.attempt
    ? undefined
    : design;
}

/**
 * 流れで、文書のやり直しのうち、今の版の分を返す。古い順である。
 *
 * パターンで直前にある文書を書き直した後は、その新しい版を書いた実行以後に足した分だけを返す(`redosSince`)。
 * 古い要件に合わせた設計のやり直しが、新しい要件に合わせた設計の上限(`mayRedo`)も、注文の引き継ぎも、食わないため。
 *
 * @param deps 要件と設計の保存先と、やり直しの保存先。
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param document 読む文書。
 * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
 */
export function currentRedosOf(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findLatestOfFlow">;
    readonly runRequirements: Pick<
      RunRequirementsRepository,
      "findLatestOfFlow"
    >;
    readonly designRedos: Pick<GateRedoRepository, "listInFlow">;
    readonly requirementsRedos: Pick<GateRedoRepository, "listInFlow">;
  },
  pattern: FlowPattern,
  document: GateDocument,
  ownerRunId: string,
): readonly InFlow<GateRedo>[] {
  const documents = documentsOf(pattern);
  // 直前の文書の、いちばん新しい版を書いた実行の回。直前の文書を書き直せば、その後の文書も書き直されるため、直前の文書だけを見る。
  const previous = documents[documents.indexOf(document) - 1];
  const since =
    previous === undefined
      ? undefined
      : findLatestDocument(deps, previous, ownerRunId)?.attempt;
  return redosSince(redosOf(deps, document).listInFlow(ownerRunId), since);
}

/**
 * 止めた実行から、文書のやり直しを頼める門を決める。
 *
 * 頼みを受ける側(`createRedoGateDocument`)と、画面に操作を出す側(`createListRuns`)が、同じ関数で決める。
 * 止まっているのは、その文書の門か、パターンでその後の文書の門であること。その文書の門では、実行の文書を、人がまだ承認していないこと。
 * 後の文書の門では、流れのいちばん新しい文書を、人が承認してあること。
 * ただし、門をまとめた流れ(`combined`)は、前の文書を承認しないまま後の門に着くので、承認がなくても頼める。
 * どちらでも、「再開」を押していないことと、この流れで頼めるやり直しの上限に達していないことが要る(`currentRedosOf`)。
 * 作業項目が止まっているか、着手のコミットがあるかは、頼みを受ける側が確かめる。
 *
 * @param deps 要件と設計の保存先と、やり直しの保存先と、上限(`gateRedoLimit`)を読む設定の保存先。
 * @param run 止めた実行。
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param document やり直す文書。
 * @param combined 実行が、門をまとめた流れか(`combinesGates`)。
 * @returns 止まっている門の理由と、人に見せた文書の指紋。やり直せなければ undefined。
 */
export function redoableGateOf(
  deps: Parameters<typeof currentRedosOf>[0] &
    Parameters<typeof findDocument>[0] & {
      readonly settings: Pick<FactorySettingsRepository, "get">;
    },
  run: Pick<
    Run,
    | "id"
    | "result"
    | "pauseReason"
    | "resumeRequestedAt"
    | "originRunId"
    | "continuesRunId"
  >,
  pattern: FlowPattern,
  document: GateDocument,
  combined: boolean,
):
  | {
      readonly pauseReason: (typeof GATE_DOCUMENTS)[GateDocument]["reviewReason"];
      readonly digest: string;
    }
  | undefined {
  if (run.result !== "paused" || run.resumeRequestedAt !== null) {
    return undefined;
  }
  const pauseReason = documentsFrom(pattern, document)
    .map((name) => GATE_DOCUMENTS[name].reviewReason)
    .find((reason) => reason === run.pauseReason);
  if (pauseReason === undefined) return undefined;
  const owner = workTreeOwnerId(run);
  const atOwnGate = pauseReason === GATE_DOCUMENTS[document].reviewReason;
  const recorded = atOwnGate
    ? findDocument(deps, document, run.id)
    : findLatestDocument(deps, document, owner);
  if (recorded === undefined) return undefined;
  const approved = documentApproved(recorded);
  if (
    (atOwnGate ? approved : !approved && !combined) ||
    !mayRedo(
      currentRedosOf(deps, pattern, document, owner).length,
      deps.settings.get().gateRedoLimit,
    )
  ) {
    return undefined;
  }
  return { pauseReason, digest: recorded.digest };
}
