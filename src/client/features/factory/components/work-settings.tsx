import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import { WrappedText } from "@/client/components/wrapped-text";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { CommitSignatureRow } from "@/client/features/factory/components/commit-signature-row";
import { CountLimitRow } from "@/client/features/factory/components/count-limit-row";
import { LaunchChoiceGroup } from "@/client/features/factory/components/launch-choice-group";
import {
  type FieldSpec,
  NumberSettingRow,
} from "@/client/features/factory/components/number-setting-row";
import { ParallelDockerRunsRow } from "@/client/features/factory/components/parallel-docker-runs-row";
import { ParallelRunsRow } from "@/client/features/factory/components/parallel-runs-row";
import { ParallelWritesRow } from "@/client/features/factory/components/parallel-writes-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { useLaunchChoices } from "@/client/features/factory/hooks/use-launch-choices";
import type { NumberSettingField } from "@/client/features/factory/hooks/use-setting-form";
import { loginRowToFocus } from "@/client/features/factory/lib/factory-status-line";
import { launchChoicesOf } from "@/client/features/factory/lib/launch-choice";
import { usageLines } from "@/client/features/factory/lib/usage";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import type { SwitchState } from "@/client/lib/switch-state";
import { codexLoginSentence } from "@/shared/codex-login-text";
import { loginSentence, type LoginState, loginState } from "@/shared/login";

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

/** CLI のログインの行。状態の文と、ログインが要るときのコマンドの箱を置く。`takesFocus` は、ログインの問題を指してこのページへ移ったときに、この行がフォーカスを受けるか。 */
function LoginRow({
  title,
  description,
  icon: Icon,
  sentence,
  command,
  showsCommand,
  takesFocus,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  sentence: string;
  command: string;
  showsCommand: boolean;
  takesFocus: boolean;
}) {
  const rowTitleId = useId();

  return (
    <SettingRow
      labelId={rowTitleId}
      title={title}
      description={description}
      layout="stack"
    >
      {/* ログインに問題があるときだけ、どの画面から来ても、この文がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
      {/* ファクトリーの知らせのリンクと、ログインの通知は、この問題を指してこのページへ移る。ログインの行は、ページの下のほうにあり、見出しへ移すだけでは見えない。 */}
      {/* 設定のほかのタブから来たときは、先に文書の順で並ぶ、選んだタブが受ける。見出しと同じく、焦点の輪は出さない。 */}
      {/* tabIndex は、いつも付ける。フォーカスを受けた後にログインできたとき、外すとフォーカスが body に落ちるため。Tab の順には入らない。 */}
      <p
        tabIndex={-1}
        data-arrival-focus={takesFocus ? ANY_ARRIVAL : undefined}
        className="flex items-start gap-2 text-sm focus:outline-none"
      >
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 text-pretty">
          <WrappedText text={sentence} />
        </span>
      </p>
      {/* ログインしたら、高さごと畳む。行の高さが一度に縮まないため。 */}
      <BelowFieldReveal show={showsCommand}>
        <CopyableCode code={command} className="pt-3" />
      </BelowFieldReveal>
    </SettingRow>
  );
}

// claude と、選んでいる codex の、ログインの行。
function LoginRows({ factory, now }: { factory: Factory; now: Date }) {
  const { login, codexLogin } = factory;
  const state = loginState(login, now.getTime());
  const focused = loginRowToFocus(factory, now);
  return (
    <>
      <LoginRow
        title="ログイン"
        description="ファクトリーは専用のフォルダのログインで claude を動かします。"
        icon={LOGIN_ICONS[state]}
        sentence={loginSentence(login, now)}
        command={login.command}
        showsCommand={state !== "logged_in"}
        takesFocus={focused === "claude"}
      />
      {codexLogin !== null && (
        <LoginRow
          title="Codex のログイン"
          description="ファクトリーは専用のフォルダのログインで codex を動かします。"
          icon={
            codexLogin.state === "logged_in"
              ? LOGIN_ICONS.logged_in
              : LOGIN_ICONS.logged_out
          }
          sentence={codexLoginSentence(codexLogin.state)}
          command={codexLogin.command}
          showsCommand={codexLogin.state === "logged_out"}
          takesFocus={focused === "codex"}
        />
      )}
    </>
  );
}

// 起動のモデルと effort のまとまり。選んだらすぐ保存する(`useLaunchChoices`)。
function LaunchChoices({ factory }: { factory: Factory }) {
  const { choices, choose } = useLaunchChoices(
    launchChoicesOf(factory.settings),
  );
  return (
    <LaunchChoiceGroup
      choices={choices}
      codexLoggedOut={
        factory.codexLogin !== null && factory.codexLogin.state !== "logged_in"
      }
      onChoose={(key, raw) => void choose(key, raw)}
    />
  );
}

function WorkSettingGroups({
  factory,
  keepAwake,
}: {
  factory: Factory;
  keepAwake: SwitchState;
}) {
  // ログインの期限と、枠が戻る時刻の書き方(今日か)を、1分ごとに見直す。
  const now = new Date(useMinuteClock(true));
  const { settings } = factory;

  return (
    <>
      <LaunchChoices factory={factory} />
      <SettingGroup title="進め方">
        <ParallelRunsRow current={settings.parallelRuns} />
        <ParallelWritesRow current={settings.parallelWrites} />
        <ParallelDockerRunsRow current={settings.parallelDockerRuns} />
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
          description="この数に達したら、新しい調査だけを控えます。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup title="アカウント">
        <LoginRows factory={factory} now={now} />
      </SettingGroup>
    </>
  );
}

/**
 * 設定の画面の「作業」のページの本文。エージェントのモデルと、作業の進め方と、新しく着手しないときの値と、claude のログインを置く。レビューに codex のモデルを選んでいる間は、codex のログインも置く。
 *
 * 数の欄とコミットの署名の欄は、行ごとに「保存」で保存する(`useSettingForm`、`useSavedTextField`)。選択欄とスイッチは、選ぶか押したらすぐ保存する(`useLaunchChoices`、`useFactoryChoice`、`useFactorySwitch`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `keepAwake` は、「スリープの防止」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function WorkSettings({
  factory,
  keepAwake,
}: {
  factory: Factory | null;
  keepAwake: SwitchState;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="作業の設定を読めませんでした。" />
  ) : (
    <WorkSettingGroups factory={factory} keepAwake={keepAwake} />
  );
}
