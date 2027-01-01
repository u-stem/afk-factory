import { useId, useLayoutEffect, useMemo, useRef } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { FloatingActions } from "@/client/components/floating-actions";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { MacOnlyNote, useOnPhone } from "@/client/components/phone-mode";
import { RenderGuard } from "@/client/components/render-guard";
import { WrappedText } from "@/client/components/wrapped-text";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { RowPresence } from "@/client/features/products/components/row-presence";
import {
  CHECK_ACTION_ICONS,
  CHECK_ACTION_LABELS,
  CheckActionButtons,
} from "@/client/features/products/components/scheduled-check-action-buttons";
import { CommandText } from "@/client/features/products/components/scheduled-check-command";
import { ScheduledCheckDialog } from "@/client/features/products/components/scheduled-check-dialog";
import {
  CheckChips,
  CheckFactList,
  CheckTitleNote,
} from "@/client/features/products/components/scheduled-check-facts";
import {
  type CommandChange,
  ScheduledCheckNotice,
} from "@/client/features/products/components/scheduled-check-notice";
import { ScheduledCheckResults } from "@/client/features/products/components/scheduled-check-results";
import {
  type RefreshedProduct,
  useRefreshScheduledChecks,
} from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import {
  type CheckActionControl,
  SCHEDULED_CHECKS_SCREEN,
  useScheduledCheckActions,
} from "@/client/features/products/hooks/use-scheduled-check-actions";
import { checkSectionOf } from "@/client/features/products/lib/scheduled-check-sections";
import {
  type CheckAction,
  checkActionsOf,
  checkNoticeOf,
  checkResultViews,
  nextRunOf,
} from "@/client/features/products/lib/scheduled-check-view";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { focusMainHeading } from "@/client/lib/main-content";

type NamedCheck = ProductScheduledCheckRow & { readonly name: string };

const SMALL_HEADING = "text-sm font-medium text-muted-foreground";

// 何を実行し、問題を見つけたら何をさせるか。どちらも、リポジトリの設定ファイルに書いてある。
function Registration({ check }: { check: NamedCheck }) {
  const commandId = useId();
  const promptId = useId();
  const { registration, setting } = check;
  const command = registration?.run ?? setting?.approvedCommand;
  return (
    <>
      {command !== undefined && (
        <section>
          <h2 id={commandId} className={SMALL_HEADING}>
            実行するコマンド
          </h2>
          <CommandText text={command} labelledBy={commandId} className="mt-3" />
        </section>
      )}
      {registration !== null && (
        <section aria-labelledby={promptId} className="mt-10">
          <h2 id={promptId} className={SMALL_HEADING}>
            問題発見時の指示
          </h2>
          <div className="mt-3">
            {/* リポジトリが書いた Markdown なので、描けなければ、そのままの文字で出す。リンクは、押せる形にしない。 */}
            <RenderGuard
              resetKey={registration.prompt}
              fallback={
                <p className="text-read/relaxed wrap-anywhere whitespace-pre-wrap">
                  {registration.prompt}
                </p>
              }
            >
              <AgentMarkdown source={registration.prompt} headingBase={3} />
            </RenderGuard>
          </div>
        </section>
      )}
      {registration !== null && (
        <p className="mt-6 text-note text-muted-foreground">
          <WrappedText text="コマンドと指示はリポジトリの設定ファイルで変更できます。" />
        </p>
      )}
    </>
  );
}

function changeOf({
  state,
  registration,
  setting,
}: NamedCheck): CommandChange | undefined {
  return state === "command_changed" &&
    registration !== null &&
    setting !== null
    ? { before: setting.approvedCommand, after: registration.run }
    : undefined;
}

// ⌘K に出す操作。選べる操作が変わったときだけ作り直す。始める関数は描くたびに変わるので、最新のものを ref から読む。
function useCheckCommands(
  offered: readonly CheckAction[],
  latestStart: CheckActionControl["start"],
): PageCommandGroup {
  const start = useRef(latestStart);
  useLayoutEffect(() => {
    start.current = latestStart;
  });
  const offeredKey = offered.join(" ");
  return useMemo(
    () => ({
      heading: "この点検",
      commands: offered.map((action) => ({
        id: action,
        label: CHECK_ACTION_LABELS[action],
        icon: CHECK_ACTION_ICONS[action],
        keywords: [],
        movesFocus: action === "configure" || action === "remove",
        onSelect: () => start.current(action),
      })),
    }),
    [offeredKey],
  );
}

/**
 * 点検1つの詳細。最近の結果を読み、設定と操作を行う。
 *
 * 組み立ては、タスクと提案の詳細と同じである。広い幅では、操作を上の帯の右に、設定と予定を右の欄に置く。
 * スマホの幅では、操作を下の帯の上に浮かせ、設定と予定を名前の下の札にする。
 * 実行できない理由があれば、そこで選べる操作と一緒に、いちばん上に出す。
 * 開いたときに、このプロダクトの設定ファイルを読み直す。
 *
 * @param props.products 設定ファイルを読み直すプロダクト。生きているすべてのものを渡す。
 */
export function ScheduledCheckPage({
  check,
  products,
}: {
  check: NamedCheck;
  products: readonly RefreshedProduct[];
}) {
  const productId = check.product.id;
  const own = useMemo(
    () => products.filter(({ id }) => id === productId),
    [products, productId],
  );
  const { refresh } = useRefreshScheduledChecks(own);
  const dialog = useScreenDialog();
  const control = useScheduledCheckActions({
    row: check,
    configure: () => dialog.setOpen(true),
    recheck: () => refresh(productId),
  });
  const onPhone = useOnPhone();
  const narrow = usePhoneWidth();
  // 予定の時刻が来ると、文が「まもなく実行します」に変わる。中身の変わらない読み直しでは描き直さないので、時計を動かす。
  const now = new Date(useMinuteClock(true));
  const section = checkSectionOf(check);
  const actions = checkActionsOf(check);
  const notice = checkNoticeOf(check);
  const next = section === "planned" ? nextRunOf(check, now) : undefined;
  const active = (check.progress?.activity ?? null) !== null;
  const commands = useCheckCommands(
    [...(notice?.actions ?? []), ...actions].filter(
      (action) => !onPhone && (action !== "run" || !active),
    ),
    control.start,
  );
  const buttons = (floating: boolean) => (
    <CheckActionButtons
      actions={actions}
      control={control}
      active={active}
      floating={floating}
    />
  );
  return (
    <Page
      back={SCHEDULED_CHECKS_SCREEN}
      title={check.name}
      titleNote={<CheckTitleNote section={section} />}
      underTitle={narrow ? <CheckChips check={check} next={next} /> : undefined}
      pinsHeader
      aside={narrow ? undefined : <CheckFactList check={check} next={next} />}
      toolbar={
        narrow ? undefined : (
          <div className="flex items-center gap-1">{buttons(false)}</div>
        )
      }
      commands={commands}
    >
      <MacOnlyNote text="点検の設定を変更できるのは Mac の画面だけです。" />
      <div className={narrow ? "mt-9" : "mt-3"}>
        {/* 承認したときなどの出入りは、高さごと動かし、下を飛ばさない。 */}
        <BelowFieldReveal show={notice !== undefined}>
          {notice !== undefined && (
            <RowPresence>
              <div className="pb-10">
                <ScheduledCheckNotice
                  notice={notice}
                  change={changeOf(check)}
                  control={control}
                />
              </div>
            </RowPresence>
          )}
        </BelowFieldReveal>
        <BelowFieldReveal show={check.setting !== null}>
          <div className="pb-10">
            <ScheduledCheckResults
              results={checkResultViews(check.results, now)}
            />
          </div>
        </BelowFieldReveal>
        <Registration check={check} />
      </div>
      {narrow && !onPhone && actions.length > 0 && (
        <FloatingActions label="この点検の操作">
          {buttons(true)}
        </FloatingActions>
      )}
      {!onPhone && (
        <ScheduledCheckDialog
          row={check}
          dialog={dialog}
          onFocusLost={focusMainHeading}
        />
      )}
    </Page>
  );
}
