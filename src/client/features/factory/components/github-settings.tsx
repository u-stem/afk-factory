import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { IssueLabelField } from "@/client/components/issue-label-field";
import { Phrases } from "@/client/components/phrases";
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
import type { Factory } from "@/client/features/factory/api/factory-api";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";
import { AuditItemDestinationRow } from "@/client/features/factory/components/audit-item-destination-row";
import { CountLimitRow } from "@/client/features/factory/components/count-limit-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import {
  parseReviewDraft,
  REVIEW_DRAFT_OPTIONS,
} from "@/client/features/factory/lib/review-draft";
import { issueLabelFailureMessages } from "@/client/features/factory/lib/setting-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import type { SwitchState } from "@/client/lib/switch-state";
import { cn } from "@/client/lib/utils";
import type { ProductSummary } from "@/shared/api-types";

/**
 * 「Issue と PR のラベル」の行。接頭辞の欄と「保存」を置く。
 *
 * 欄の後ろに、固定の末尾を付けて見せる(`IssueLabelField`)。プロダクトが自分の接頭辞を決めていなければ、この接頭辞を使う。
 */
function IssueLabelRow({ prefix, suffix }: { prefix: string; suffix: string }) {
  const rowTitleId = useId();
  const field = useSavedTextField({
    loaded: prefix,
    save: (text) => updateFactorySettings({ issueLabelPrefix: text }),
    failureMessages: issueLabelFailureMessages,
  });

  return (
    <SettingRow
      labelId={rowTitleId}
      title="Issue と PR のラベル"
      description="足す Issue と、レビューする PR に付けるラベルです。"
    >
      <div className="@xl:w-72">
        <IssueLabelField field={field} labelId={rowTitleId} suffix={suffix} />
      </div>
    </SettingRow>
  );
}

/**
 * 「PR のレビュー」が入っている間だけ出す行。足せる数、投稿、書き方、再レビューと自動修正の回数を決める。
 *
 * 投稿、書き方、指摘の自動修正は、押したか選んだらすぐ保存する。数の欄は、「保存」で保存する。
 */
function ReviewPostingRows({ factory }: { factory: Factory }) {
  const { settings } = factory;
  const posting = useFactorySwitch(
    "pullRequestReviewPosting",
    settings.pullRequestReviewPosting,
    "レビューの投稿を切り替えられませんでした。もう一度お試しください。",
  );
  const draft = useFactoryChoice(
    settings.reviewDraft,
    "レビューの書き方を変えられませんでした。もう一度お試しください。",
    (next) => ({ reviewDraft: next }),
  );
  const findingFix = useFactorySwitch(
    "reviewFindingFix",
    settings.reviewFindingFix,
    "指摘の自動修正を切り替えられませんでした。もう一度お試しください。",
  );
  const draftTitleId = useId();
  const draftDescription = REVIEW_DRAFT_OPTIONS.find(
    (option) => option.value === draft.value,
  )?.description;

  return (
    <>
      <CountLimitRow
        field="pullRequestOpenItemLimit"
        description="PR から足した終わっていないレビューがこの数に達したら、減るまで足しません。"
        factory={factory}
      />
      <SwitchSettingRow
        title="レビューの投稿"
        description="レビューの結果をあなたのアカウントで PR に書きます。1つのレビューにまとめます。承認と変更の依頼はしません。"
        checked={posting.checked}
        onCheckedChange={(next) => void posting.setChecked(next)}
      />
      <SettingRow
        labelId={draftTitleId}
        title="レビューの書き方"
        description="レビューを送らない下書きで書くか、すぐ送るかです。下書きは GitHub で読んであなたが送ります。"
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
          <Phrases text={draftDescription ?? ""} />
        </p>
      </SettingRow>
      <CountLimitRow
        field="rereviewLimit"
        description="人の操作を挟まずに再レビューを続ける回数です。増やすと、上限で止まっていた PR の再レビューが始まることがあります。"
        factory={factory}
      />
      <SwitchSettingRow
        title="指摘の自動修正"
        description="ファクトリーが作った PR のレビューの指摘を元のタスクに渡して直し、直した後にもう一度レビューします。レビューの投稿が切れていても直します。"
        checked={findingFix.checked}
        onCheckedChange={(next) => void findingFix.setChecked(next)}
      />
      <CountLimitRow
        field="findingFixLimit"
        description="この回数に達したら、自動では直しません。"
        factory={factory}
      />
    </>
  );
}

function GitHubSettingRows({
  factory,
  products,
  issueIntake,
  pullRequestReview,
}: {
  factory: Factory;
  products: readonly ProductSummary[];
  issueIntake: SwitchState;
  pullRequestReview: SwitchState;
}) {
  const { settings } = factory;
  const prePrReview = useFactorySwitch(
    "prePrReview",
    settings.prePrReview,
    "PR 前のレビューを切り替えられませんでした。もう一度お試しください。",
  );
  const mergedAudit = useFactorySwitch(
    "mergedAudit",
    settings.mergedAudit,
    "マージした PR の監査を切り替えられませんでした。もう一度お試しください。",
  );

  return (
    <>
      {/* スイッチは、押したらすぐ保存する(「保存」は置かない)。 */}
      <SettingGroup title="Issue">
        {/* 「Issue からの追加」は、それが使うラベルの行の上に置く。入れると何が起きるかを、先に読めるようにするため。 */}
        <SwitchSettingRow
          title="Issue からの追加"
          description="ラベルを付けた Issue からタスクを足します。"
          checked={issueIntake.checked}
          onCheckedChange={(next) => void issueIntake.setChecked(next)}
        />
        <CountLimitRow
          field="issueOpenItemLimit"
          description="Issue から足した終わっていないタスクがこの数に達したら、減るまで足しません。"
          factory={factory}
        />
        <IssueLabelRow
          prefix={settings.issueLabelPrefix}
          suffix={factory.issueLabelSuffix}
        />
      </SettingGroup>
      <SettingGroup title="PR を出す前">
        <SwitchSettingRow
          title="PR 前のレビュー"
          description="PR を出す前に、ファクトリーが自分の変更をレビューし、指摘を直してから出します。注意が必要な変更、大きい変更、要件を承認したタスクは、切れていてもレビューします。"
          checked={prePrReview.checked}
          onCheckedChange={(next) => void prePrReview.setChecked(next)}
        />
      </SettingGroup>
      <SettingGroup title="PR を出した後">
        {/* 「PR のレビュー」は、結果をファクトリーの画面で読めることを、説明で伝える。GitHub に書くかは、次の「レビューの投稿」が決める。 */}
        <SwitchSettingRow
          title="PR のレビュー"
          description="ラベルを付けた PR を読んでレビューします。結果はファクトリーの画面で読めます。"
          checked={pullRequestReview.checked}
          onCheckedChange={(next) => void pullRequestReview.setChecked(next)}
        />
        {/* PR から足せる数から、指摘の自動修正を続ける回数までの行は、「PR のレビュー」が入っている間だけ出す。切れている間は、値を残して隠す。 */}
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
        {/* 修正の回数の2つは、「PR のレビュー」が切れていても効くので、いつも出す。 */}
        <CountLimitRow
          field="ciFixLimit"
          description="「人の依頼を挟まない修正の回数」にも数えるので、小さいほうで止まります。"
          factory={factory}
        />
        <CountLimitRow
          field="automatedRevisionLimit"
          description="画面と CLI からの依頼を挟まずに、修正を続ける回数です。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup title="マージした後">
        <SwitchSettingRow
          title="マージした PR の監査"
          description="ファクトリーが作ってマージされた PR を、エージェントが見直して調査として残します。注意が必要な変更と大きい変更の PR は1日の数を限らずに、ほかは「監査の抜き取りの1日の数」まで選びます。"
          checked={mergedAudit.checked}
          onCheckedChange={(next) => void mergedAudit.setChecked(next)}
        />
        <CountLimitRow
          field="auditOpenItemLimit"
          description="終わっていない監査がこの数に達したら、減るまで自動では足しません。あなたが頼む監査は数の上限に掛かりません。"
          factory={factory}
        />
        <CountLimitRow
          field="auditDailySampleLimit"
          description="注意が必要な変更と大きい変更の PR を除いて、1日に選ぶ数です。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup title="提案">
        <AuditItemDestinationRow
          destination={settings.auditItemDestination}
          products={products}
        />
        <CountLimitRow
          field="improvementOpenItemLimit"
          description="終わっていない再発防止のタスクがこの数に達したら、減るまで足しません。"
          factory={factory}
        />
      </SettingGroup>
    </>
  );
}

/**
 * 設定の画面の「GitHub」のページの本文。Issue からの追加、Issue と PR のラベル、PR のレビュー、PR 前のレビュー、マージした PR の監査、提案のタスクの行き先と、それぞれの回数と件数の上限の行を置く。
 *
 * ラベルの欄(`useSavedTextField`)と、回数と件数の上限の欄(`CountLimitRow`)は、「保存」で保存する。スイッチ(Issue からの追加、PR のレビュー、レビューの投稿、指摘の自動修正、PR 前のレビュー、マージした PR の監査)と、レビューの書き方の選択は、押したか選んだらすぐ保存する(`useFactorySwitch`、`useFactoryChoice`)。
 * PR から足せる数、レビューの投稿と書き方、再レビューの回数、指摘の自動修正とその回数の行は、「PR のレビュー」が入っている間だけ出す。
 * 提案のタスクの行き先は、選んだらすぐ保存する(`useFactoryChoice`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。`products` は、行き先の選択肢にする、生きているプロダクト。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `issueIntake` は、「Issue からの追加」の入切。`pullRequestReview` は、「PR のレビュー」の入切。どちらもアプリの枠が持ち、コマンドパレットと共有する。
 */
export function GitHubSettings({
  factory,
  products,
  issueIntake,
  pullRequestReview,
}: {
  factory: Factory | null;
  products: readonly ProductSummary[];
  issueIntake: SwitchState;
  pullRequestReview: SwitchState;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="GitHub の設定を読めませんでした。" />
  ) : (
    <GitHubSettingRows
      factory={factory}
      products={products}
      issueIntake={issueIntake}
      pullRequestReview={pullRequestReview}
    />
  );
}
