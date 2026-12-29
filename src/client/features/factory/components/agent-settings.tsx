import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useId, useState } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { RecentEfforts } from "@/client/features/factory/api/recent-efforts-api";
import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import { CommitSignatureRow } from "@/client/features/factory/components/commit-signature-row";
import { CountLimitRow } from "@/client/features/factory/components/count-limit-row";
import { LaunchChoiceGroup } from "@/client/features/factory/components/launch-choice-group";
import {
  type FieldSpec,
  limitFields,
  NumberSettingRow,
} from "@/client/features/factory/components/number-setting-row";
import { ParallelRunsRow } from "@/client/features/factory/components/parallel-runs-row";
import { ParallelWritesRow } from "@/client/features/factory/components/parallel-writes-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { StageLimitsGroup } from "@/client/features/factory/components/stage-limits-group";
import { useLaunchChoices } from "@/client/features/factory/hooks/use-launch-choices";
import {
  type NumberSettingField,
  type SettingTexts,
} from "@/client/features/factory/hooks/use-setting-form";
import { launchChoicesOf } from "@/client/features/factory/lib/launch-choice";
import { typedSettings } from "@/client/features/factory/lib/setting-input";
import { usageLines } from "@/client/features/factory/lib/usage";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import type { SwitchState } from "@/client/lib/switch-state";
import { loginSentence, type LoginState, loginState } from "@/shared/login";
import { stageStartTexts } from "@/shared/stage-limit-text";

const LIMIT_FIELDS = limitFields("timeLimitMinutes", "budgetUsd");

const USAGE_THRESHOLD_FIELDS = [
  {
    field: "usageThresholdPercent",
    unit: "%",
    unitBefore: false,
    inputMode: "numeric",
  },
] as const satisfies readonly FieldSpec<NumberSettingField>[];

const WEEKLY_USAGE_THRESHOLD_FIELDS = [
  {
    field: "weeklyUsageThresholdPercent",
    unit: "%",
    unitBefore: false,
    inputMode: "numeric",
  },
] as const satisfies readonly FieldSpec<NumberSettingField>[];

const REVIEW_BACKLOG_FIELDS = [
  {
    field: "reviewBacklogLimit",
    unit: "件",
    unitBefore: false,
    inputMode: "numeric",
  },
] as const satisfies readonly FieldSpec<NumberSettingField>[];

// 状態は、色ではなくアイコンと文で伝える(docs/ui/principles.md の「色」)。
const LOGIN_ICONS: Readonly<Record<LoginState, LucideIcon>> = {
  logged_in: CircleCheckIcon,
  expiring: ClockAlertIcon,
  expired: CircleAlertIcon,
  logged_out: CircleAlertIcon,
};

/** 「ログイン」の行。状態の文と、ログインが要るときのコマンドの箱を置く。 */
function LoginRow({ login, now }: { login: Factory["login"]; now: Date }) {
  const rowTitleId = useId();
  const state = loginState(login, now.getTime());
  const Icon = LOGIN_ICONS[state];

  return (
    <SettingRow
      labelId={rowTitleId}
      title="ログイン"
      description="ファクトリーは専用のフォルダのログインで claude を動かします。"
      layout="stack"
    >
      {/* ログインに問題があるときだけ、どの画面から来ても、この文がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
      {/* ファクトリーの知らせのリンクと、ログインの通知は、この問題を指してこのページへ移る。ログインの行は、ページの下のほうにあり、見出しへ移すだけでは見えない。 */}
      {/* 設定のほかのタブから来たときは、先に文書の順で並ぶ、選んだタブが受ける。見出しと同じく、焦点の輪は出さない。 */}
      {/* tabIndex は、いつも付ける。フォーカスを受けた後にログインできたとき、外すとフォーカスが body に落ちるため。Tab の順には入らない。 */}
      <p
        tabIndex={-1}
        data-arrival-focus={state === "logged_in" ? undefined : ANY_ARRIVAL}
        className="flex items-start gap-2 text-sm focus:outline-none"
      >
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 text-pretty">
          <Phrases text={loginSentence(login, now)} />
        </span>
      </p>
      {/* ログインしたら、高さごと畳む。行の高さが一度に縮まないため。 */}
      <BelowFieldReveal show={state !== "logged_in"}>
        <CopyableCode code={login.command} className="pt-3" />
      </BelowFieldReveal>
    </SettingRow>
  );
}

// 起動のモデルと effort のまとまり。選んだらすぐ保存する(`useLaunchChoices`)。
function LaunchChoices({
  settings,
  recentEfforts,
}: {
  settings: Factory["settings"];
  recentEfforts: RecentEfforts | null;
}) {
  const { choices, choose } = useLaunchChoices(launchChoicesOf(settings));
  return (
    <LaunchChoiceGroup
      choices={choices}
      onChoose={(key, raw) => void choose(key, raw)}
      recentEfforts={recentEfforts}
    />
  );
}

function AgentSettingRows({
  factory,
  recentEfforts,
  stageUsages,
  keepAwake,
}: {
  factory: Factory;
  recentEfforts: RecentEfforts | null;
  stageUsages: StageUsages | null;
  keepAwake: SwitchState;
}) {
  // ログインの期限と、枠が戻る時刻の書き方(今日か)を、1分ごとに見直す。
  const now = new Date(useMinuteClock(true));
  const { settings } = factory;
  // 上限の行が、まだ保存していない欄の文字。始められない組と合計の知らせを、保存の前に出すために持つ。
  const [texts, setTexts] = useState<SettingTexts<NumberSettingField>>({});
  const onTexts = useCallback(
    (changed: SettingTexts<NumberSettingField>) =>
      setTexts((current) => ({ ...current, ...changed })),
    [],
  );
  const typed = typedSettings(settings, texts);

  return (
    <>
      <LaunchChoices settings={settings} recentEfforts={recentEfforts} />
      <SettingGroup title="進め方">
        <ParallelRunsRow current={settings.parallelRuns} />
        <ParallelWritesRow current={settings.parallelWrites} />
        {/* スイッチは、押したらすぐ保存する(「保存」は置かない)。 */}
        <SwitchSettingRow
          title="スリープの防止"
          description="実行か点検が進んでいる間は Mac がスリープしないようにします。"
          checked={keepAwake.checked}
          onCheckedChange={(next) => void keepAwake.setChecked(next)}
        />
        <CommitSignatureRow
          signature={settings.commitSignature}
          defaultSignature={factory.defaultCommitSignature}
        />
      </SettingGroup>
      <SettingGroup
        title="新しく着手しないとき"
        description="どれかがこの値に達したら、下がるまで新しく着手しません。"
      >
        <NumberSettingRow
          title="5時間の枠の使用率"
          note={usageLines(factory.usage, now, "five_hour")}
          fields={USAGE_THRESHOLD_FIELDS}
          initial={settings}
        />
        <NumberSettingRow
          title="週の枠の使用率"
          description="5時間の枠のほかは、どの枠もこの値を使います。"
          note={usageLines(factory.usage, now, "weekly")}
          fields={WEEKLY_USAGE_THRESHOLD_FIELDS}
          initial={settings}
        />
        <NumberSettingRow
          title="PR の確認待ちの上限"
          description="入力待ちのタスクも、この数に数えます。"
          fields={REVIEW_BACKLOG_FIELDS}
          initial={settings}
        />
        <CountLimitRow
          field="reportedInvestigationLimit"
          description="結果の確認を待つ調査の数です。控えるのは、新しい調査だけです。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup title="アカウント">
        <LoginRow login={factory.login} now={now} />
      </SettingGroup>
      <SettingGroup title="1つの作業の上限">
        <NumberSettingRow
          title="1回の実行の上限"
          description="1回の実行に使える時間と金額です。やり直すと新しく数えます。金額は API の料金に換算した目安で、請求される額ではありません。"
          fields={LIMIT_FIELDS}
          initial={settings}
          notes={stageStartTexts(typed, typed, factory.limitDefaults.starts)}
          onTexts={onTexts}
        />
        <CountLimitRow
          field="gateRedoLimit"
          description="1つの作業で、要件か設計のやり直しを頼める回数です。"
          factory={factory}
        />
      </SettingGroup>
      <StageLimitsGroup
        saved={settings}
        typed={typed}
        run={typed}
        defaults={factory.limitDefaults}
        usages={stageUsages}
        onTexts={onTexts}
      />
    </>
  );
}

/**
 * 設定の画面の「エージェント」のページの本文。1回の実行の上限、工程ごとの上限、要件と設計のやり直しの回数、モデル、effort、着手を控える使用率、PR の確認待ちの上限、確認待ちの調査の上限、同時に進める数、スリープの防止、claude のログイン、コミットの署名の行を置く。
 *
 * 数の欄とコミットの署名の欄は、行ごとに「保存」で保存する(`useSettingForm`、`useSavedTextField`)。モデルと effort の選択と、同時に進める数の選択は、選んだらすぐ保存する(`useLaunchChoices`、`useFactoryChoice`)。スイッチ(スリープの防止)は、押したらすぐ保存する(`useFactorySwitch`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `recentEfforts` は、effort を指定していない最近の実行で使われた値。このページのルートの loader が読む。一度も読めていなければ null で、添える文を出さない。
 * `stageUsages` は、工程ごとの最近の実績。同じ loader が読む。一度も読めていなければ null で、読めなかったことを書く。上限の欄と保存は、そのまま使える。
 * `keepAwake` は、「スリープの防止」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function AgentSettings({
  factory,
  recentEfforts,
  stageUsages,
  keepAwake,
}: {
  factory: Factory | null;
  recentEfforts: RecentEfforts | null;
  stageUsages: StageUsages | null;
  keepAwake: SwitchState;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="エージェントの設定を読めませんでした。" />
  ) : (
    <AgentSettingRows
      factory={factory}
      recentEfforts={recentEfforts}
      stageUsages={stageUsages}
      keepAwake={keepAwake}
    />
  );
}
