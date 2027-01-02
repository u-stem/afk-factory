import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  type FactorySettings,
  updateFactorySettings,
} from "@/client/features/factory/api/factory-api";
import { settleSwitch } from "@/client/features/factory/lib/switch-settlement";
import type { SwitchState } from "@/client/lib/switch-state";

/** アプリの枠から入れ切りする、ファクトリーの設定の項目。 */
export type FactorySwitchField = Extract<
  keyof FactorySettings,
  | "autoRun"
  | "keepAwake"
  | "issueIntake"
  | "pullRequestReview"
  | "pullRequestReviewPosting"
  | "reviewFindingFix"
  | "prePrReview"
  | "mergedAudit"
  | "autoUpdate"
  | "mcpDocumentApproval"
  | "mcpResultAnswers"
  | "mcpWorkRequests"
  | "mcpGithubWrites"
  | "mcpWorkflowApproval"
>;

// 項目の名前を動的なキーにすると型が崩れるので、項目ごとに変更を作る。
function changeOf(
  field: FactorySwitchField,
  next: boolean,
): Partial<FactorySettings> {
  switch (field) {
    case "autoRun":
      return { autoRun: next };
    case "keepAwake":
      return { keepAwake: next };
    case "issueIntake":
      return { issueIntake: next };
    case "pullRequestReview":
      return { pullRequestReview: next };
    case "pullRequestReviewPosting":
      return { pullRequestReviewPosting: next };
    case "reviewFindingFix":
      return { reviewFindingFix: next };
    case "prePrReview":
      return { prePrReview: next };
    case "mergedAudit":
      return { mergedAudit: next };
    case "autoUpdate":
      return { autoUpdate: next };
    case "mcpDocumentApproval":
      return { mcpDocumentApproval: next };
    case "mcpResultAnswers":
      return { mcpResultAnswers: next };
    case "mcpWorkRequests":
      return { mcpWorkRequests: next };
    case "mcpGithubWrites":
      return { mcpGithubWrites: next };
    case "mcpWorkflowApproval":
      return { mcpWorkflowApproval: next };
  }
}

/**
 * ファクトリーの設定の入と切(「自動進行」「スリープの防止」「Issue からの追加」「PR のレビュー」「レビューの投稿」「指摘の自動修正」「PR 前のレビュー」「マージした PR の監査」「自動で更新する」「要件と設計の承認」「結果の確認と回答」「作業の依頼」「GitHub への書き込み」「ワークフローの変更の承認」)を扱う。押したらすぐ見た目を変え、結果を待たない。
 *
 * アプリの枠で項目ごとに1回だけ呼び、サイドバーの行(自動進行)か設定の画面のスイッチ(スリープの防止、Issue からの追加、PR のレビュー)と、コマンドパレットの両方へ渡す。見た目の元を1つにするため。
 * コマンドパレットに並べない入切(レビューの投稿、指摘の自動修正、PR 前のレビュー、マージした PR の監査、自動で更新する、要件と設計の承認、結果の確認と回答、作業の依頼、GitHub への書き込み、ワークフローの変更の承認)は、設定の画面の行が、その場で1回だけ呼ぶ。
 * 保存が成功したら、ルートの loader の読み直しを待つ。成功のトーストは出さない(スイッチの見た目が結果)。
 * 失敗したら、最後に保存できた値へ見た目を戻して、エラーのトーストを出す。
 * 続けて押して保存が重なったときは、最後に押した分の結果だけで、見た目を戻すかを決める(`settleSwitch`)。
 * 前に押した分も、保存できたら読み直す。
 * loader の値が変わったら、見た目もそれに合わせる。ほかの場所で切り替えたときと、読み直しで状態が変わったときのため。
 *
 * @param field 入れ切りする設定の項目。
 * @param enabled ルートの loader が読んだ、今の設定。
 * @param failureMessage 保存に失敗したときに、トーストで知らせる文。
 * @returns 見た目の入切(`checked`)と、変える関数(`setChecked`)。`setChecked` は、保存と読み直しが終わると解決する。
 */
export function useFactorySwitch(
  field: FactorySwitchField,
  enabled: boolean,
  failureMessage: string,
): SwitchState {
  const router = useRouter();
  const [checked, setCheckedState] = useState(enabled);
  const [loaded, setLoaded] = useState(enabled);
  // 最後に押した分の番号と、最後に保存できた値。
  const lastRequest = useRef(0);
  const saved = useRef(enabled);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== enabled) {
    setLoaded(enabled);
    setCheckedState(enabled);
  }
  useEffect(() => {
    saved.current = enabled;
  }, [enabled]);

  const setChecked = async (next: boolean) => {
    lastRequest.current += 1;
    const request = lastRequest.current;
    setCheckedState(next);
    const result = await updateFactorySettings(changeOf(field, next));
    if (result.ok) saved.current = next;
    const settlement = settleSwitch(result.ok, request === lastRequest.current);
    if (settlement === "revert") {
      setCheckedState(saved.current);
      notifyError(failureMessage);
    }
    if (settlement === "reload") {
      await router.invalidate().catch(() => undefined);
    }
  };

  return { checked, setChecked };
}
