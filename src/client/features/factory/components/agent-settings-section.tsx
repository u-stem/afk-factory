import { useRouter } from "@tanstack/react-router";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockAlertIcon,
  CopyIcon,
  type LucideIcon,
  RotateCwIcon,
} from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId, useRef } from "react";

import {
  BelowFieldReveal,
  FieldError,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  type NumberSettingField,
  useSettingForm,
} from "@/client/features/factory/hooks/use-setting-form";
import {
  loginSentence,
  type LoginState,
  loginState,
} from "@/client/features/factory/lib/login";
import { usageSentence } from "@/client/features/factory/lib/usage";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isComposing } from "@/client/lib/keyboard";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 数の欄の1つ。`unit` は欄の中に添える単位で、`unitBefore` なら数の前に置く。`label` は、行に欄が2つあるときに見分ける名前。 */
type FieldSpec<Field extends NumberSettingField> = {
  readonly field: Field;
  readonly unit: string;
  readonly unitBefore: boolean;
  readonly label?: string;
  readonly inputMode: "numeric" | "decimal";
};

const LIMIT_FIELDS = [
  {
    field: "timeLimitMinutes",
    unit: "分",
    unitBefore: false,
    label: "時間",
    inputMode: "numeric",
  },
  {
    field: "budgetUsd",
    unit: "$",
    unitBefore: true,
    label: "金額",
    inputMode: "decimal",
  },
] as const satisfies readonly FieldSpec<NumberSettingField>[];

const READ_ONLY_LIMIT_FIELDS = [
  {
    field: "readOnlyTimeLimitMinutes",
    unit: "分",
    unitBefore: false,
    label: "時間",
    inputMode: "numeric",
  },
  {
    field: "readOnlyBudgetUsd",
    unit: "$",
    unitBefore: true,
    label: "金額",
    inputMode: "decimal",
  },
] as const satisfies readonly FieldSpec<NumberSettingField>[];

const USAGE_THRESHOLD_FIELDS = [
  {
    field: "usageThresholdPercent",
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

/** 設定の画面の1行の、数の欄と「保存」。欄の下に、エラーと `children`(添え書き)を置く。 */
function NumberSettingRow<Field extends NumberSettingField>({
  title,
  description,
  fields,
  initial,
  children,
}: {
  title: string;
  description: string;
  fields: readonly FieldSpec<Field>[];
  initial: Readonly<Record<Field, number>>;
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
        <div className="flex flex-wrap items-center gap-2">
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
              <div key={spec.field} className="relative w-28 shrink-0">
                {spec.label !== undefined && (
                  <span id={labelId} hidden>
                    {spec.label}
                  </span>
                )}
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

/** ログインのコマンドをコピーするボタン。押したら少しの間だけ「コピーしました」に替える。 */
function CopyButton({
  onCopy,
  copied,
}: {
  onCopy: () => void;
  copied: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      variant="outline"
      asChild
      className={cn("shrink-0", MOTION_BUTTON_TRANSITION)}
    >
      <m.button type="button" onClick={onCopy} {...tapMotion(reduceMotion)}>
        {/* 2つの文を重ねて、長いほうの幅を保つ。入れ替わっても、左のコマンドの箱の幅が変わらないため。 */}
        {/* 読み上げの名前は「コピー」のままにし、済んだことは下の読み上げの領域で伝える。 */}
        <span className="grid">
          <m.span
            className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
            initial={false}
            animate={{ opacity: copied ? 0 : 1 }}
            transition={SELECTION_FADE}
          >
            <CopyIcon aria-hidden="true" />
            コピー
          </m.span>
          <m.span
            aria-hidden="true"
            className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
            initial={false}
            animate={{ opacity: copied ? 1 : 0 }}
            transition={SELECTION_FADE}
          >
            <CheckIcon />
            コピーしました
          </m.span>
        </span>
      </m.button>
    </Button>
  );
}

/** 「ログイン」の行。状態の文と、ログインが要るときのコマンドの箱を置く。 */
function LoginRow({ login, now }: { login: Factory["login"]; now: Date }) {
  const rowTitleId = useId();
  const codeRef = useRef<HTMLElement>(null);
  const copied = useBriefConfirmation();
  const state = loginState(login, now.getTime());
  const Icon = LOGIN_ICONS[state];

  const copy = () => {
    // 安全でない接続などでは `navigator.clipboard` がなく、呼ぶとその場で投げる。
    // then の中で呼び、投げても書き込めなかったときと同じ扱いにする。
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(login.command))
      .then(copied.show, () => {
        // 書き込めなかったら、コマンドを選んでおく。⌘C で写せるようにするため。
        const code = codeRef.current;
        if (code !== null) window.getSelection()?.selectAllChildren(code);
      });
  };

  return (
    <SettingRow
      labelId={rowTitleId}
      title="ログイン"
      description="ファクトリーは、専用のフォルダのログインで claude を動かします。"
    >
      <div className="min-w-0">
        <p className="flex items-start gap-2 text-sm">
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
          {/* 箱に最小の幅を持たせ、ボタンと並べると狭すぎる幅では、ボタンを次の行へ送る。 */}
          <div className="flex flex-wrap items-center gap-2 pt-3">
            {/* 1行のまま横に流す。折り返すと、貼るときに改行が混ざって見えるため。 */}
            <div className="flex h-9 min-w-0 flex-1 basis-60 items-center overflow-x-auto rounded-md border border-border bg-muted px-3">
              <code
                ref={codeRef}
                className="font-mono text-[13px] whitespace-pre"
              >
                {login.command}
              </code>
            </div>
            <CopyButton onCopy={copy} copied={copied.shown} />
          </div>
        </BelowFieldReveal>
        <p aria-live="polite" className="sr-only">
          {copied.shown ? "コピーしました。" : ""}
        </p>
      </div>
    </SettingRow>
  );
}

function AgentSettingRows({ factory }: { factory: Factory }) {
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
        title="読むだけの実行の上限"
        description="設定の案を作るときなど、リポジトリを読むだけの実行に使える時間と金額です。金額は API の料金に換算した目安で、請求される額ではありません。"
        fields={READ_ONLY_LIMIT_FIELDS}
        initial={settings}
      />
      <NumberSettingRow
        title="新しく着手しない使用率"
        description="5時間の枠の使用率がこの値に達したら、枠が戻るまで新しく着手しません。"
        fields={USAGE_THRESHOLD_FIELDS}
        initial={settings}
      >
        <p className="pt-2 text-[13px] text-pretty text-muted-foreground tabular-nums">
          <Phrases text={usageSentence(factory.usage, now)} />
        </p>
      </NumberSettingRow>
      <NumberSettingRow
        title="確認待ちの上限"
        description="確認待ちの項目がこの数に達したら、新しく着手しません。"
        fields={REVIEW_BACKLOG_FIELDS}
        initial={settings}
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
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-border py-6">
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
 * 設定の画面の「エージェント」の節。1回の実行の上限、着手を控える使用率、確認待ちの上限、claude のログインを置く。
 *
 * 数の欄は、行ごとに「保存」で保存する(`useSettingForm`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、欄の代わりに、読めなかったことと再読み込みのボタンを出す。
 */
export function AgentSettingsSection({ factory }: { factory: Factory | null }) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        エージェント
      </h2>
      {factory === null ? (
        <AgentSettingsLoadFailed />
      ) : (
        <AgentSettingRows factory={factory} />
      )}
    </section>
  );
}
