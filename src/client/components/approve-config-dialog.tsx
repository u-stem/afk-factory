import { m } from "motion/react";
import { type KeyboardEvent, useId, useRef } from "react";

import { ConfigRow, ConfigRowList } from "@/client/components/config-row-list";
import { DiscardButton } from "@/client/components/discard-button";
import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import { Textarea } from "@/client/components/ui/textarea";
import {
  type ApprovalSnapshot,
  useApprovalForm,
} from "@/client/hooks/use-approval-form";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import {
  type ApprovalFailure,
  type ApprovalFailureText,
  type ApprovalField,
  checkField,
  rowField,
} from "@/client/lib/approval-errors";
import type { ShownApproval } from "@/client/lib/approval-form";
import {
  APPROVAL_ADD_TEXTS,
  APPROVAL_NOTE,
  APPROVAL_SUBMIT_TEXT,
  APPROVAL_TITLE,
  approvalRowLabels,
  CLAUDE_MD_SWITCH_LABEL,
  CLAUDE_MD_SWITCH_NOTE,
} from "@/client/lib/approval-text";
import {
  CHECKS_COLUMN_HEADINGS,
  DRAFT_SECTIONS,
} from "@/client/lib/draft-text";
import { isComposing, isSaveShortcut } from "@/client/lib/keyboard";
import { isFocusLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { code } from "@/client/lib/text-parts";
import type { ApprovalConfig } from "@/shared/api-types";

// 欄の目印。Enter で次の欄へ移るときに、ダイアログの中の欄を上から順に探す。
const FIELD_MARK = "data-approval-field";

// 欄の Enter。改行も、フォームの暗黙の送信もしない。コマンドは1行で、流すことは「流して確かめる」でだけ決めるため。
// 修飾キーのない Enter では、次の欄へ移る(作業項目のダイアログのタイトルと同じ)。⌘ + Enter は、フォームが受けて送る。
function moveOnEnter(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
) {
  const native = event.nativeEvent;
  if (event.key !== "Enter" || isComposing(native)) return;
  event.preventDefault();
  if (native.metaKey || native.ctrlKey || native.shiftKey || native.altKey) {
    return;
  }
  const fields = Array.from(
    event.currentTarget.form?.querySelectorAll<HTMLElement>(
      `[${FIELD_MARK}]`,
    ) ?? [],
  );
  fields[fields.indexOf(event.currentTarget) + 1]?.focus();
}

// コードを書く欄の共通の属性。字体はコードの字体にし、ブラウザの補完と自動の修正を切る。
// 狭い幅では 16px のままにする。iOS が、それより小さい字の欄で、画面を拡大するため。
const CODE_FIELD = {
  autoComplete: "off",
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
  enterKeyHint: "next",
  onKeyDown: moveOnEnter,
} as const;
const CODE_FIELD_CLASS = "font-mono md:text-[13px]";
// コマンドの欄は、1行なら入力欄と同じ高さ(36px)にし、折り返したら行ごとに伸ばす(`field-sizing-content`)。
// 高さは手で変えない。全文が見えるように伸びるため。
const COMMAND_FIELD_CLASS = `${CODE_FIELD_CLASS} min-h-9 resize-none py-[7px] leading-5`;

// 狭い幅で欄が縦に並ぶときの、欄ごとの名札。広い幅では、列の見出し(`ConfigRowList` の `columns`)が代わる。
// 欄の名前は欄に付いているので、読み上げからは外す。
function NarrowColumnLabel({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="mb-1 block text-[13px] text-muted-foreground sm:hidden"
    >
      {children}
    </span>
  );
}

/**
 * 設定の案を確かめるダイアログ。リポジトリの設定の画面の「確かめて PR にする」と、初期設定の項目の「承認…」から開く。
 *
 * 案を、その場で直せる欄で並べる。`setup`、`checks`、`protectedPaths` は、行を足すことも消すこともできる。
 * `protectedPaths` と `prTemplate` を直せない承認(初期設定の項目)では、この2つの欄を出さない(`editsPaths` が偽)。
 * 開くと「キャンセル」にフォーカスを置く。流すことを、Enter の押し間違えで決めないため。
 * 「流して確かめる」(⌘ + Enter)で、開いたときの試みと版に向けて承認を送る。入力、下書き、送った後の扱いは `useApprovalForm` にある。
 * 閉じたら、開いたボタンへフォーカスを戻す。状態が替わって消えていれば、`focusFallback` が移す。
 * 案が `CLAUDE.md` を持つときだけ、末尾に「`CLAUDE.md` も足す」のスイッチを置く。中身は、画面で読めるので、ここでは出さない。
 * 理由と出どころは繰り返さない。画面で読んで判断し、ダイアログでは直すだけにするため。
 *
 * `scopeId` は、下書きを分ける、承認の相手の ID(リポジトリの行の ID か、作業項目の ID)。
 * `opener` は、開いたボタンの目印の問い合わせ(`CSS.escape` 済みの属性セレクター)。
 * `failureText` は、失敗の理由ごとのエラーの文。
 * `afterNote` は、見出しの下の注意の次の行に足す文(初期設定の項目が、PR まで進むことを伝える)。
 */
export function ApproveConfigDialog({
  scopeId,
  snapshot,
  dialog,
  approve,
  failureText,
  editsPaths,
  opener,
  focusFallback,
  afterNote,
}: {
  scopeId: string;
  snapshot: ApprovalSnapshot;
  dialog: ReturnType<typeof useScreenDialog>;
  approve: (
    shown: ShownApproval,
    config: ApprovalConfig,
    claudeMd: boolean,
  ) => Promise<{ readonly ok: true } | ApprovalFailure>;
  failureText: ApprovalFailureText;
  editsPaths: boolean;
  opener: string;
  focusFallback: () => void;
  afterNote?: string | undefined;
}) {
  const { open, setOpen, discardFocusReturn } = dialog;
  const reduceMotion = usePrefersReducedMotion();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const form = useApprovalForm({
    scopeId,
    snapshot,
    open,
    close: () => setOpen(false),
    approve,
    failureText,
  });
  const { values, errors, session } = form;
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    resetAfterClose: form.resetAfterClose,
    // 戻す先は、覚えた要素ではなく目印で探す。開いている間に読み直されて、帯が描き直されていることがあるため。
    restoreFocus: () => {
      discardFocusReturn();
      // ほかのダイアログに場を譲って閉じたときは、フォーカスがそちらにあるので、奪わない。
      if (!isFocusLost(document.activeElement)) return;
      // 開く前のボタンがまだ使えれば、そこへ戻す。
      const button = document.querySelector<HTMLElement>(opener);
      if (button !== null && !isFocusLost(button)) {
        button.focus({ preventScroll: true });
        return;
      }
      // 状態が替わって消えていれば、呼び出し側が決めた先へ移す。
      focusFallback();
    },
    discardFocusReturn,
  });
  const { open: paletteOpen } = useCommandPalette();
  const id = useId();
  const claudeMdId = `${id}-claude-md`;
  const claudeMdNoteId = `${claudeMdId}-note`;
  const errorId = (field: ApprovalField) => `${id}-${field}-error`;
  // 欄の要素と、エラーとの結び付き。
  const fieldProps = (field: ApprovalField) => ({
    [FIELD_MARK]: "",
    ref: form.register(field),
    "aria-invalid": errors.fields[field] !== undefined || undefined,
    "aria-describedby":
      errors.fields[field] === undefined ? undefined : errorId(field),
  });
  const fieldError = (field: ApprovalField) => (
    <FieldError
      key={session}
      id={errorId(field)}
      message={errors.fields[field]}
    />
  );
  const save = () => {
    void form.save();
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title={APPROVAL_TITLE}
      description={
        <>
          <TextParts parts={APPROVAL_NOTE} />
          {afterNote !== undefined && (
            <span className="mt-1 block">{afterNote}</span>
          )}
        </>
      }
      {...dialogProps}
      onSubmit={save}
      onKeyDown={(event) => {
        const apple = isApplePlatform(navigator.userAgent);
        if (!isSaveShortcut(event.nativeEvent, apple, paletteOpen)) return;
        event.preventDefault();
        save();
      }}
      footer={
        <>
          {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
          <DiscardButton
            key={`discard-${session}`}
            visible={form.changed}
            disabled={form.saving}
            onClick={() => {
              // 入力は、閉じる動きが終わってから初めの値に戻る(resetAfterClose)。
              form.discard();
              setOpen(false);
            }}
          />
          <FooterMessageRow
            key={`message-${session}`}
            visible={errors.form !== undefined}
          >
            <FormAlert message={errors.form} failures={form.failures} />
          </FooterMessageRow>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              asChild
              variant="outline"
              className={MOTION_BUTTON_TRANSITION}
            >
              <m.button
                ref={cancelRef}
                type="button"
                onClick={() => setOpen(false)}
                {...tapMotion(reduceMotion)}
              >
                キャンセル
              </m.button>
            </Button>
            <SaveButton
              label={APPROVAL_SUBMIT_TEXT}
              pendingText="承認中"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <ConfigRowList
        title={DRAFT_SECTIONS.setup.title}
        keyName={DRAFT_SECTIONS.setup.key}
        addLabel={APPROVAL_ADD_TEXTS.setup}
        onAdd={() => form.addRow("setup")}
        addRef={form.register("setup")}
        error={errors.fields.setup}
        session={session}
      >
        {values.setup.map((row, index) => {
          const labels = approvalRowLabels("setup", index, "");
          const field = rowField("setup", row.id);
          return (
            <ConfigRow
              key={row.id}
              removeLabel={labels.remove}
              onRemove={() => form.removeRow("setup", row.id)}
            >
              <Textarea
                {...CODE_FIELD}
                {...fieldProps(field)}
                className={COMMAND_FIELD_CLASS}
                value={row.run}
                onChange={(event) =>
                  form.setSetupRun(row.id, event.target.value)
                }
                aria-label={labels.field}
                placeholder="コマンド"
              />
              {fieldError(field)}
            </ConfigRow>
          );
        })}
      </ConfigRowList>

      <ConfigRowList
        title={DRAFT_SECTIONS.checks.title}
        keyName={DRAFT_SECTIONS.checks.key}
        columns={[CHECKS_COLUMN_HEADINGS.name, CHECKS_COLUMN_HEADINGS.run]}
        addLabel={APPROVAL_ADD_TEXTS.checks}
        onAdd={() => form.addRow("checks")}
        addRef={form.register("checks")}
        error={errors.fields.checks}
        session={session}
      >
        {values.checks.map((row, index) => {
          const labels = approvalRowLabels("checks", index, row.name);
          const name = checkField(row.id, "name");
          const run = checkField(row.id, "run");
          return (
            <ConfigRow
              key={row.id}
              removeLabel={labels.remove}
              onRemove={() => form.removeRow("checks", row.id)}
              // 狭い幅では名前とコマンドが縦に並ぶので、組と組の間を広げる。
              // 「消す」は、名札(24px)の分だけ下げ、名前の欄の縦の中央に揃える。
              className="max-sm:pb-4 max-sm:[&>button]:mt-6.5"
            >
              <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <div>
                  <NarrowColumnLabel>
                    {CHECKS_COLUMN_HEADINGS.name}
                  </NarrowColumnLabel>
                  <Input
                    {...CODE_FIELD}
                    {...fieldProps(name)}
                    className={CODE_FIELD_CLASS}
                    value={row.name}
                    onChange={(event) =>
                      form.setCheck(row.id, { name: event.target.value })
                    }
                    aria-label={labels.name}
                    placeholder={CHECKS_COLUMN_HEADINGS.name}
                  />
                  {fieldError(name)}
                </div>
                <div>
                  <NarrowColumnLabel>
                    {CHECKS_COLUMN_HEADINGS.run}
                  </NarrowColumnLabel>
                  <Textarea
                    {...CODE_FIELD}
                    {...fieldProps(run)}
                    className={COMMAND_FIELD_CLASS}
                    value={row.run}
                    onChange={(event) =>
                      form.setCheck(row.id, { run: event.target.value })
                    }
                    aria-label={labels.field}
                    placeholder={CHECKS_COLUMN_HEADINGS.run}
                  />
                  {fieldError(run)}
                </div>
              </div>
            </ConfigRow>
          );
        })}
      </ConfigRowList>

      {editsPaths && (
        // 右端を、並びの欄の右端(「消す」の左)に揃える。
        <div className="pr-10">
          <div className="grid gap-2">
            <div className="flex items-baseline justify-between gap-3">
              <Label htmlFor={`${id}-pr-template`}>
                {DRAFT_SECTIONS.prTemplate.title}
              </Label>
              <span className="shrink-0">
                <TextParts parts={[code(DRAFT_SECTIONS.prTemplate.key)]} />
              </span>
            </div>
            <Input
              {...CODE_FIELD}
              {...fieldProps("prTemplate")}
              id={`${id}-pr-template`}
              className={CODE_FIELD_CLASS}
              value={values.prTemplate}
              onChange={(event) => form.setPrTemplate(event.target.value)}
              // 空なら、テンプレートを使わない(帯の「なし」と同じ)。
              placeholder="なし"
            />
          </div>
          {fieldError("prTemplate")}
        </div>
      )}

      {editsPaths && (
        <ConfigRowList
          title={DRAFT_SECTIONS.protectedPaths.title}
          keyName={DRAFT_SECTIONS.protectedPaths.key}
          addLabel={APPROVAL_ADD_TEXTS.protectedPaths}
          onAdd={() => form.addRow("protectedPaths")}
          addRef={form.register("protectedPaths")}
          error={errors.fields.protectedPaths}
          session={session}
        >
          {values.protectedPaths.map((row, index) => {
            const labels = approvalRowLabels("protectedPaths", index, "");
            const field = rowField("protectedPaths", row.id);
            return (
              <ConfigRow
                key={row.id}
                removeLabel={labels.remove}
                onRemove={() => form.removeRow("protectedPaths", row.id)}
              >
                <Input
                  {...CODE_FIELD}
                  {...fieldProps(field)}
                  className={CODE_FIELD_CLASS}
                  value={row.path}
                  onChange={(event) => form.setPath(row.id, event.target.value)}
                  aria-label={labels.field}
                  placeholder="パス"
                />
                {fieldError(field)}
              </ConfigRow>
            );
          })}
        </ConfigRowList>
      )}

      {snapshot.claudeMd !== null && (
        // 右端を、並びの欄の右端(「消す」の左)に揃える。
        <div className="pr-10">
          <div className="flex items-start gap-3">
            <div className="flex h-5 items-center">
              <Switch
                {...{ [FIELD_MARK]: "" }}
                id={claudeMdId}
                checked={values.claudeMd}
                onCheckedChange={form.setClaudeMd}
                aria-describedby={claudeMdNoteId}
              />
            </div>
            <div className="min-w-0">
              <Label
                htmlFor={claudeMdId}
                className="block cursor-pointer leading-5"
              >
                <TextParts parts={CLAUDE_MD_SWITCH_LABEL} />
              </Label>
              <p
                id={claudeMdNoteId}
                className="mt-1 text-[13px] text-pretty text-muted-foreground"
              >
                <Phrases text={CLAUDE_MD_SWITCH_NOTE} />
              </p>
            </div>
          </div>
        </div>
      )}
    </FormDialog>
  );
}
