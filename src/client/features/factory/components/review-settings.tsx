import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { SettingGroup } from "@/client/components/setting-group";
import { SETTING_ROW_BELOW, SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { WrappedText } from "@/client/components/wrapped-text";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { AuditItemDestinationRow } from "@/client/features/factory/components/audit-item-destination-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import {
  parseReviewDraft,
  REVIEW_DRAFT_OPTIONS,
} from "@/client/features/factory/lib/review-draft";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import type { SwitchState } from "@/client/lib/switch-state";
import { cn } from "@/client/lib/utils";
import type { ProductSummary } from "@/shared/api-types";

/**
 * 「PR のレビュー」が入っている間だけ出す行。投稿、書き方、指摘の自動修正を決める。
 *
 * どれも、押したか選んだらすぐ保存する。
 */
function ReviewPostingRows({ factory }: { factory: Factory }) {
  const { settings } = factory;
  const posting = useFactorySwitch(
    "pullRequestReviewPosting",
    settings.pullRequestReviewPosting,
    "レビューの投稿を切り替えられませんでした。もう一度試してください。",
  );
  const draft = useFactoryChoice(
    settings.reviewDraft,
    "レビューの投稿方法を変えられませんでした。もう一度試してください。",
    (next) => ({ reviewDraft: next }),
  );
  const findingFix = useFactorySwitch(
    "reviewFindingFix",
    settings.reviewFindingFix,
    "指摘の自動修正を切り替えられませんでした。もう一度試してください。",
  );
  const draftTitleId = useId();
  const draftDescription = REVIEW_DRAFT_OPTIONS.find(
    (option) => option.value === draft.value,
  )?.description;

  return (
    <>
      <SwitchSettingRow
        title="レビューの投稿"
        description="結果をあなたのアカウントで PR に投稿します。承認と変更の依頼はしません。"
        checked={posting.checked}
        onCheckedChange={(next) => void posting.setChecked(next)}
      />
      <SettingRow
        labelId={draftTitleId}
        title="レビューの投稿方法"
        description="下書きは、あなたが GitHub で読んで送信します。"
      >
        <Select
          value={draft.value}
          onValueChange={(next) => {
            const choice = parseReviewDraft(next);
            if (choice !== undefined) void draft.setValue(choice);
          }}
        >
          <SelectTrigger
            aria-labelledby={draftTitleId}
            className="w-full @xl:w-52"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REVIEW_DRAFT_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p
          className={cn(
            SETTING_ROW_BELOW,
            "mt-2 text-note text-pretty text-muted-foreground",
          )}
        >
          <WrappedText text={draftDescription ?? ""} />
        </p>
      </SettingRow>
      <SwitchSettingRow
        title="指摘の自動修正"
        description="ファクトリーの PR への指摘を自動で直し、もう一度レビューします。"
        checked={findingFix.checked}
        onCheckedChange={(next) => void findingFix.setChecked(next)}
      />
    </>
  );
}

function ReviewSettingGroups({
  factory,
  products,
  pullRequestReview,
}: {
  factory: Factory;
  products: readonly ProductSummary[];
  pullRequestReview: SwitchState;
}) {
  const { settings } = factory;
  const prePrReview = useFactorySwitch(
    "prePrReview",
    settings.prePrReview,
    "PR 前のレビューを切り替えられませんでした。もう一度試してください。",
  );
  const mergedAudit = useFactorySwitch(
    "mergedAudit",
    settings.mergedAudit,
    "マージした PR の監査を切り替えられませんでした。もう一度試してください。",
  );

  return (
    <>
      {/* スイッチは、押したらすぐ保存する(「保存」は置かない)。 */}
      <SettingGroup title="PR を出す前">
        <SwitchSettingRow
          title="PR 前のレビュー"
          description="変更をレビューし、指摘を直してから PR を出します。注意が必要な変更などは、無効でもレビューします。"
          checked={prePrReview.checked}
          onCheckedChange={(next) => void prePrReview.setChecked(next)}
        />
      </SettingGroup>
      <SettingGroup title="PR を出した後">
        {/* GitHub に書くかは、この行ではなく、次の「レビューの投稿」が決める。 */}
        <SwitchSettingRow
          title="PR のレビュー"
          description="ラベルを付けた PR をレビューします。"
          checked={pullRequestReview.checked}
          onCheckedChange={(next) => void pullRequestReview.setChecked(next)}
        />
        {/* 投稿から、指摘の自動修正までの行は、「PR のレビュー」が入っている間だけ出す。切れている間は、値を残して隠す。 */}
        {/* 開いた画面では動かさず(initial={false})、スイッチを押したときだけ、高さごと出入りする。 */}
        {/* 畳み終えたときに、フォーカスが行き場を失っていないかを調べる。畳まれた行の中にあったフォーカスが、body へ落ちたままにしないため。 */}
        <AnimatePresence
          initial={false}
          onExitComplete={focusMainHeadingIfLost}
        >
          {pullRequestReview.checked && (
            <HeightReveal key="review-posting">
              {/* 行どうしの線(最初の行の上の線を引かない決まり)が、この箱の中でも続くよう、箱の上の線は、中の箱が引く。 */}
              <div className="border-t border-border">
                <ReviewPostingRows factory={factory} />
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </SettingGroup>
      <SettingGroup title="マージした後">
        <SwitchSettingRow
          title="マージした PR の監査"
          description="ファクトリーの PR をマージ後に見直し、見つかった不具合を直すタスクを追加します。"
          checked={mergedAudit.checked}
          onCheckedChange={(next) => void mergedAudit.setChecked(next)}
        />
      </SettingGroup>
      <SettingGroup title="提案">
        <AuditItemDestinationRow
          destination={settings.auditItemDestination}
          products={products}
        />
      </SettingGroup>
    </>
  );
}

/**
 * 設定の画面の「レビュー」のページの本文。ファクトリーが変更を見直す3つの時(PR を出す前、出した後、マージした後)と、提案の行き先を置く。
 *
 * スイッチと選択欄は、押したか選んだらすぐ保存する(`useFactorySwitch`、`useFactoryChoice`)。
 * レビューの投稿と書き方、指摘の自動修正の行は、「PR のレビュー」が入っている間だけ出す。
 * 回数と件数の上限は、「上限」のページにある(`LimitSettings`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。`products` は、行き先の選択肢にする、生きているプロダクト。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `pullRequestReview` は、「PR のレビュー」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function ReviewSettings({
  factory,
  products,
  pullRequestReview,
}: {
  factory: Factory | null;
  products: readonly ProductSummary[];
  pullRequestReview: SwitchState;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="レビューの設定を読めませんでした。" />
  ) : (
    <ReviewSettingGroups
      factory={factory}
      products={products}
      pullRequestReview={pullRequestReview}
    />
  );
}
