import { useRouter } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockAlertIcon,
  type LucideIcon,
  RotateCwIcon,
} from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import {
  BelowFieldReveal,
  FieldError,
  SaveButton,
} from "@/client/components/form-feedback";
import { IssueLabelField } from "@/client/components/issue-label-field";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import {
  type NumberSettingField,
  useSettingForm,
} from "@/client/features/factory/hooks/use-setting-form";
import {
  parseReviewDraft,
  REVIEW_DRAFT_OPTIONS,
} from "@/client/features/factory/lib/review-draft";
import {
  parseReviewMention,
  REVIEW_MENTION_OPTIONS,
} from "@/client/features/factory/lib/review-mention";
import { issueLabelFailureMessages } from "@/client/features/factory/lib/setting-errors";
import { usageLines } from "@/client/features/factory/lib/usage";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import { isComposing } from "@/client/lib/keyboard";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import type { SwitchState } from "@/client/lib/switch-state";
import { cn } from "@/client/lib/utils";
import { loginSentence, type LoginState, loginState } from "@/shared/login";

/** 数の欄の1つ。`unit` は欄の中に添える単位で、`unitBefore` なら数の前に置く。`label` は、行に欄が2つあるときに見分ける名前。 */
type FieldSpec<Field extends NumberSettingField> = {
  readonly field: Field;
  readonly unit: string;
  readonly unitBefore: boolean;
  readonly label?: string;
  readonly inputMode: "numeric" | "decimal";
};

/** 時間と金額の2つの欄。上限の行が、欄のキーだけを替えて、単位と見分ける名前を揃えるために使う。 */
function limitFields<
  Time extends NumberSettingField,
  Budget extends NumberSettingField,
>(timeField: Time, budgetField: Budget) {
  return [
    {
      field: timeField,
      unit: "分",
      unitBefore: false,
      label: "時間",
      inputMode: "numeric",
    },
    {
      field: budgetField,
      unit: "$",
      unitBefore: true,
      label: "金額",
      inputMode: "decimal",
    },
  ] as const satisfies readonly FieldSpec<NumberSettingField>[];
}

const LIMIT_FIELDS = limitFields("timeLimitMinutes", "budgetUsd");

// 2つの欄の単位が同じ(%)なので、見分ける名前を、欄の上にも見せる(`NumberSettingRow` の `showLabels`)。
const USAGE_THRESHOLD_FIELDS = [
  {
    field: "usageThresholdPercent",
    unit: "%",
    unitBefore: false,
    label: "5時間の枠",
    inputMode: "numeric",
  },
  {
    field: "weeklyUsageThresholdPercent",
    unit: "%",
    unitBefore: false,
    label: "週の枠",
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

/**
 * 設定の画面の1行の、数の欄と「保存」。欄の下に、エラーと `children`(添え書き)を置く。
 * `showLabels` が真なら、欄の見分ける名前(`label`)を、欄の上にも見せる。単位だけでは欄を見分けられない行が使う。
 */
function NumberSettingRow<Field extends NumberSettingField>({
  title,
  description,
  fields,
  initial,
  showLabels = false,
  children,
}: {
  title: string;
  description: string;
  fields: readonly FieldSpec<Field>[];
  initial: Readonly<Record<Field, number>>;
  showLabels?: boolean;
  children?: ReactNode;
}) {
  const rowTitleId = useId();
  const baseId = useId();
  const form = useSettingForm(
    fields.map((spec) => spec.field),
    initial,
    (field) => fields.find((spec) => spec.field === field)?.label,
  );
  const errorId = (field: Field) => `${baseId}-${field}-error`;

  return (
    <SettingRow labelId={rowTitleId} title={title} description={description}>
      <form
        noValidate
        className="min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <div
          className={cn(
            "flex flex-wrap gap-2",
            showLabels ? "items-end" : "items-center",
          )}
        >
          {fields.map((spec) => {
            const unitId = `${baseId}-${spec.field}-unit`;
            const labelId = `${baseId}-${spec.field}-label`;
            const invalid = form.errors.fields[spec.field] !== undefined;
            const unit = (
              // 単位は欄の名前の一部として読ませる(aria-labelledby)。ここでは読み上げから外し、二度読ませない。
              <span
                id={unitId}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-y-0 flex items-center text-sm text-muted-foreground",
                  spec.unitBefore ? "left-3" : "right-3",
                )}
              >
                {spec.unit}
              </span>
            );
            return (
              <div key={spec.field} className="w-28 shrink-0">
                {spec.label !== undefined && (
                  <span
                    id={labelId}
                    className={
                      showLabels
                        ? "block pb-1 text-xs text-muted-foreground"
                        : "hidden"
                    }
                  >
                    {spec.label}
                  </span>
                )}
                <div className="relative">
                  {spec.unitBefore && unit}
                  {/* 外観の行と同じく、行の名前で欄を名付け、欄が2つなら見分ける名前と単位を足す。 */}
                  <Input
                    ref={form.inputRef(spec.field)}
                    aria-labelledby={[
                      rowTitleId,
                      ...(spec.label === undefined ? [] : [labelId]),
                      unitId,
                    ].join(" ")}
                    value={form.text(spec.field)}
                    onChange={(event) =>
                      form.setText(spec.field, event.target.value)
                    }
                    onKeyDown={(event) => {
                      // 変換を確定する Enter で、フォームを送らない。
                      if (
                        event.key === "Enter" &&
                        isComposing(event.nativeEvent)
                      ) {
                        event.preventDefault();
                      }
                    }}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? errorId(spec.field) : undefined}
                    inputMode={spec.inputMode}
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    className={cn(
                      "tabular-nums",
                      spec.unitBefore ? "pl-7" : "pr-9",
                    )}
                  />
                  {!spec.unitBefore && unit}
                </div>
              </div>
            );
          })}
          <SaveButton
            label="保存"
            saving={form.saving}
            pending={form.pending}
            saved={form.saved}
            showShortcut={false}
          />
        </div>
        {/* 欄が横に並ぶので、エラーは欄の並びの下に、欄の順で出す。欄が2つの行では、文の頭の欄の名前で、どの欄の誤りかを伝える。 */}
        {fields.map((spec) => (
          <FieldError
            key={spec.field}
            id={errorId(spec.field)}
            message={form.errors.fields[spec.field]}
          />
        ))}
        {/* 欄に結べないエラー(通信の失敗)も、欄の下に出す。保存の操作(「保存」)が、欄の横にあるため。 */}
        <FieldError id={`${baseId}-form-error`} message={form.errors.form} />
        {children}
        {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
        <p aria-live="polite" className="sr-only">
          <span key={form.announcement?.key}>{form.announcement?.text}</span>
        </p>
      </form>
    </SettingRow>
  );
}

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
      <IssueLabelField field={field} labelId={rowTitleId} suffix={suffix} />
    </SettingRow>
  );
}

/** 「ログイン」の行。状態の文と、ログインが要るときのコマンドの箱を置く。 */
function LoginRow({ login, now }: { login: Factory["login"]; now: Date }) {
  const rowTitleId = useId();
  const state = loginState(login, now.getTime());
  const Icon = LOGIN_ICONS[state];

  return (
    <SettingRow
      labelId={rowTitleId}
      title="ログイン"
      description="ファクトリーは、専用のフォルダのログインで claude を動かします。"
    >
      <div className="min-w-0">
        {/* ログインに問題があるときだけ、どの画面から来ても、この文がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
        {/* ファクトリーの知らせのリンクと、ログインの通知は、この問題を指してこのページへ移る。ログインの行は、ページの最後にあり、見出しへ移すだけでは見えない。 */}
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
      </div>
    </SettingRow>
  );
}

/**
 * 「レビューの投稿」の3つの行。投稿するか、だれを呼ぶか、どのレビューを下書きで書くか。
 *
 * 「PR のレビュー」が切れている間は、投稿のスイッチを押せない見た目にし、理由を添える。ファクトリーは、レビューを始めない間、投稿もしない。
 * 3つとも、押したか選んだらすぐ保存する。
 */
function ReviewPostingRows({
  settings,
  reviewOn,
}: {
  settings: Factory["settings"];
  reviewOn: boolean;
}) {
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
  const mention = useFactoryChoice(
    settings.reviewMention,
    "レビューの呼びかけを変えられませんでした。もう一度お試しください。",
    (next) => ({ reviewMention: next }),
  );
  const mentionTitleId = useId();
  const draftTitleId = useId();
  const mentionDescription = REVIEW_MENTION_OPTIONS.find(
    (option) => option.value === mention.value,
  )?.description;
  const draftDescription = REVIEW_DRAFT_OPTIONS.find(
    (option) => option.value === draft.value,
  )?.description;

  return (
    <>
      <SwitchSettingRow
        title="レビューの投稿"
        description="レビューの結果を、あなたのアカウントで PR に書きます。1つのレビューにまとめます。承認と変更の依頼は、しません。"
        checked={posting.checked}
        onCheckedChange={(next) => void posting.setChecked(next)}
        unavailableReason={
          reviewOn ? undefined : "「PR のレビュー」を入れると、変えられます。"
        }
      />
      <SettingRow
        labelId={mentionTitleId}
        title="レビューの呼びかけ"
        description="レビューの先頭で呼ぶ人です。Bot は呼びません。"
      >
        <div className="min-w-0">
          <Select
            value={mention.value}
            onValueChange={(next) => {
              const choice = parseReviewMention(next);
              if (choice !== undefined) void mention.setValue(choice);
            }}
          >
            <SelectTrigger
              aria-labelledby={mentionTitleId}
              className="w-full sm:w-60"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REVIEW_MENTION_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
            <Phrases text={mentionDescription ?? ""} />
          </p>
        </div>
      </SettingRow>
      <SettingRow
        labelId={draftTitleId}
        title="レビューの書き方"
        description="レビューを、送らない下書きで書くか、すぐ送るかです。下書きは、GitHub で読んで、あなたが送ります。"
      >
        <div className="min-w-0">
          <Select
            value={draft.value}
            onValueChange={(next) => {
              const choice = parseReviewDraft(next);
              if (choice !== undefined) void draft.setValue(choice);
            }}
          >
            <SelectTrigger
              aria-labelledby={draftTitleId}
              className="w-full sm:w-60"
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
          <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
            <Phrases text={draftDescription ?? ""} />
          </p>
        </div>
      </SettingRow>
    </>
  );
}

function AgentSettingRows({
  factory,
  keepAwake,
  issueIntake,
  pullRequestReview,
}: {
  factory: Factory;
  keepAwake: SwitchState;
  issueIntake: SwitchState;
  pullRequestReview: SwitchState;
}) {
  // ログインの期限と、枠が戻る時刻の書き方(今日か)を、1分ごとに見直す。
  const now = new Date(useMinuteClock(true));
  const { settings } = factory;

  return (
    <>
      <NumberSettingRow
        title="1回の実行の上限"
        description="1回の実行に使える時間と金額です。やり直すと、新しく数えます。金額は API の料金に換算した目安で、請求される額ではありません。"
        fields={LIMIT_FIELDS}
        initial={settings}
      />
      <NumberSettingRow
        title="新しく着手しない使用率"
        description="枠ごとに、使用率がその枠の値に達したら、下がるまで新しく着手しません。5時間の枠以外の枠は、週の枠の値を使います。"
        fields={USAGE_THRESHOLD_FIELDS}
        initial={settings}
        showLabels
      >
        <div className="pt-2 text-[13px] text-pretty text-muted-foreground tabular-nums">
          {usageLines(factory.usage, now).map((line) => (
            <p key={line}>
              <Phrases text={line} />
            </p>
          ))}
        </div>
      </NumberSettingRow>
      <NumberSettingRow
        title="PR の確認待ちの上限"
        description="PR の確認待ちの項目がこの数に達したら、新しく着手しません。入力待ちの項目も、この数に数えます。"
        fields={REVIEW_BACKLOG_FIELDS}
        initial={settings}
      />
      {/* スイッチは、押したらすぐ保存する(「保存」は置かない)。ログインの行は、ページの最後に置く。 */}
      {/* 「Issue からの追加」は、それが使うラベルの行の上に置く。入れると何が起きるかを、先に読めるようにするため。 */}
      <SwitchSettingRow
        title="Issue からの追加"
        description="ラベルを付けた Issue から、作業項目を足します。"
        checked={issueIntake.checked}
        onCheckedChange={(next) => void issueIntake.setChecked(next)}
      />
      <IssueLabelRow
        prefix={settings.issueLabelPrefix}
        suffix={factory.issueLabelSuffix}
      />
      {/* 「PR のレビュー」は、結果をファクトリーの画面で読めることを、説明で伝える。GitHub に書くかは、次の「レビューの投稿」が決める。 */}
      <SwitchSettingRow
        title="PR のレビュー"
        description="ラベルを付けた PR を読んで、レビューします。結果は、ファクトリーの画面で読めます。"
        checked={pullRequestReview.checked}
        onCheckedChange={(next) => void pullRequestReview.setChecked(next)}
      />
      <ReviewPostingRows
        settings={settings}
        reviewOn={pullRequestReview.checked}
      />
      <SwitchSettingRow
        title="スリープの防止"
        description="実行が進んでいる間、Mac がスリープしないようにします。"
        checked={keepAwake.checked}
        onCheckedChange={(next) => void keepAwake.setChecked(next)}
      />
      <LoginRow login={factory.login} now={now} />
    </>
  );
}

/** ファクトリーの状態を一度も読めなかったときの表示。押すと読み直す。 */
function AgentSettingsLoadFailed() {
  const router = useRouter();
  const reduceMotion = usePrefersReducedMotion();
  // 読めたら、押したボタンは欄に替わって消えるので、行き場を失ったフォーカスを見出しへ移す。
  const retry = () => {
    void router
      .invalidate()
      .catch(() => undefined)
      .then(focusMainHeadingIfLost);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-6">
      <p className="text-sm text-muted-foreground">
        <Phrases text="エージェントの設定を読めませんでした。" />
      </p>
      <Button
        variant="outline"
        size="sm"
        asChild
        className={MOTION_BUTTON_TRANSITION}
      >
        <m.button type="button" onClick={retry} {...tapMotion(reduceMotion)}>
          <RotateCwIcon aria-hidden="true" />
          再読み込み
        </m.button>
      </Button>
    </div>
  );
}

/**
 * 設定の画面の「エージェント」のページの本文。1回の実行の上限、着手を控える使用率、PR の確認待ちの上限、Issue からの追加、Issue と PR のラベル、PR のレビュー、レビューの投稿、レビューの呼びかけ、レビューの書き方、スリープの防止、claude のログインの行を置く。
 *
 * 数の欄と Issue のラベルの欄は、行ごとに「保存」で保存する(`useSettingForm`、`useSavedTextField`)。スイッチ(Issue からの追加、PR のレビュー、レビューの投稿、スリープの防止)と、レビューの呼びかけと書き方の選択は、押したか選んだらすぐ保存する(`useFactorySwitch`、`useFactoryChoice`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `keepAwake` は、「スリープの防止」の入切。`issueIntake` は、「Issue からの追加」の入切。`pullRequestReview` は、「PR のレビュー」の入切。いずれもアプリの枠が持ち、コマンドパレットと共有する。
 */
export function AgentSettings({
  factory,
  keepAwake,
  issueIntake,
  pullRequestReview,
}: {
  factory: Factory | null;
  keepAwake: SwitchState;
  issueIntake: SwitchState;
  pullRequestReview: SwitchState;
}) {
  return factory === null ? (
    <AgentSettingsLoadFailed />
  ) : (
    <AgentSettingRows
      factory={factory}
      keepAwake={keepAwake}
      issueIntake={issueIntake}
      pullRequestReview={pullRequestReview}
    />
  );
}
