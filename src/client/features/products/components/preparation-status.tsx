import { FileCogIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useState } from "react";

import { ApproveConfigDialog } from "@/client/components/approve-config-dialog";
import { ExternalLink } from "@/client/components/external-link";
import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { TextParts } from "@/client/components/text-parts";
import type {
  PreparationAction,
  PreparationSummary,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import {
  ExcludedCommands,
  PreparationDraft,
} from "@/client/features/products/components/preparation-draft";
import { PreparationNotice } from "@/client/features/products/components/preparation-notice";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import { RowNotice } from "@/client/features/products/components/row-notice";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { usePreparation } from "@/client/features/products/hooks/use-preparation";
import { initialApproval } from "@/client/features/products/lib/preparation-approval";
import {
  draftFailureGuidance,
  draftFailureText,
  draftUsageText,
  PREPARATION_ACTION_TEXTS,
  PREPARATION_APPROVE_TEXT,
  preparationActionLabel,
  preparationApproveLabel,
  preparationFailureMessage,
} from "@/client/features/products/lib/preparation-text";
import { focusRowLink } from "@/client/features/products/lib/row-focus";
import { type ApprovalSnapshot } from "@/client/hooks/use-approval-form";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import {
  PREPARATION_CONFIG_MISSING_TEXT,
  PREPARATION_DISMISSED_TEXT,
  PREPARATION_DRAFTING_TEXT,
  PREPARATION_FAILED_TEXT,
  PREPARATION_QUEUED_TEXT,
  PREPARATION_TITLE,
  PREPARATION_VERIFY_QUEUED_TEXT,
  PREPARATION_VERIFYING_TEXT,
  preparationDoneText,
  preparationReviewText,
} from "@/shared/preparation-text";

// PR の確認を待っている間の文。「PR #12」を、新しいタブで PR を開くリンクにする。
// 後ろの文の頭の「の」を、リンクの後で改行しない(`edges`)。
function ReviewText({ prNumber, prUrl }: { prNumber: number; prUrl: string }) {
  const { before, link, after } = preparationReviewText(prNumber);
  return (
    <>
      <Phrases text={before} />
      <ExternalLink href={prUrl}>
        <Phrases text={link} />
      </ExternalLink>
      <Phrases text={after} edges={{ before: link }} />
    </>
  );
}

// 案作りに使った時間と金額。実行のタブの回の見出しと同じ書き方で、「·」の前は改行しない。
function UsageText({
  usage,
}: {
  usage: NonNullable<Extract<PreparationSummary, { kind: "failed" }>["usage"]>;
}) {
  return <span className="tabular-nums">{draftUsageText(usage)}</span>;
}

// 設定の PR がマージされた後の文。「PR #12」を、新しいタブで PR を開くリンクにする。
function DoneText({
  prNumber,
  prUrl,
}: Pick<Extract<PreparationSummary, { kind: "done" }>, "prNumber" | "prUrl">) {
  const { before, link, after } = preparationDoneText(prNumber);
  return (
    <>
      <Phrases text={before} />
      <ExternalLink href={prUrl}>
        <Phrases text={link} />
      </ExternalLink>
      <Phrases text={after} edges={{ before: link }} />
    </>
  );
}

// 案を作れなかった1行の小さな文を開いた中身。理由の文と、あれば詳細と、次にすることの案内と、入れなかったコマンドと、使った時間と金額を出す。
// 詳細は、エージェントやリポジトリが書いた文を含みうるので、文として出す(リンクにも Markdown にもしない)。
// 間は `mt-1.5` にし、1行の小さな文を開いた中の間(まとまりの上の `mt-1.5` と、記録の文と操作の `mt-1.5`)と揃える。
function FailureDetails({
  failure,
}: {
  failure: Extract<PreparationSummary, { kind: "failed" }>;
}) {
  const guidance = draftFailureGuidance(failure.failureKind);
  return (
    <>
      <p>
        <Phrases text={draftFailureText(failure.failureKind)} />
      </p>
      {failure.detail !== null && (
        // 折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す(承認待ちの帯の出力と同じ)。
        <pre className="mt-1.5 max-h-64 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[12px] leading-5 text-foreground">
          <code>{failure.detail}</code>
        </pre>
      )}
      {guidance !== null && (
        <p className="mt-1.5">
          <TextParts parts={guidance} />
        </p>
      )}
      {failure.excluded.length > 0 && (
        <ExcludedCommands excluded={failure.excluded} className="mt-1.5" />
      )}
      {failure.usage !== null && (
        <p className="mt-1.5">
          <UsageText usage={failure.usage} />
        </p>
      )}
    </>
  );
}

/**
 * 登録済みのリポジトリの行の下に出す、リポジトリの準備の状態。
 *
 * 案を作っている間と、その順番を待つ間は、1行の小さな文を出す。
 * 承認待ちは、帯(`RowNotice`)に、承認待ちに戻った理由(あれば先頭)と案を出し、「確かめて PR にする」(先頭)、「作り直す」、「やめる」を置く。
 * 「確かめて PR にする」は、確かめのダイアログを開く。ダイアログが見せる試み、版、初めの値は、開いた時点のものに固定する。
 * 確かめの順番を待つ間は、文と「中止」を出す。確かめている間は、文だけを出す。
 * PR の確認を待つ間は、PR へのリンクを含む文を出す。
 * PR がマージされて済みになった後は、その PR へのリンクを含む文を出す。
 * やめたときと、済みの後に設定のファイルがないと分かったときは、文と「作り直す」を出す。
 * 試みがなく、設定のファイルがないと分かっているときは、同じ文と「案を作る」を出す。自動進行が切れていても、押せば案作りが始まる。
 * 失敗は、文と「作り直す」を出し、文を押すと理由が開く。「作り直す」は閉じていても出す。
 * 開いた中には、理由の文の次に、画面に出してよい詳細(あれば)と、使った時間と金額(あれば)も出す。
 * 流せる検証がなかった失敗は、開いた中に、次にすることの案内と、入れなかったコマンドの開閉する行も出す。
 * 試みがなく設定のファイルがあるか分からないときと、PR のない済みは、何も出さない。
 * 出入りは高さごと動かす(`HeightReveal`)。状態が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる(`StateSwap`)。
 * 案を作っている間と順番待ちの間では、置き換えない。替わるのは文だけで、`RowStatusLine` が文だけを置き換えるため。
 * 画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function PreparationStatus({
  productId,
  repository,
}: {
  productId: string;
  repository: RepositorySummary;
}) {
  const { preparation, fullName } = repository;
  const { act, draft, acting, pending, approve, dialog } = usePreparation(
    productId,
    repository,
  );
  const [failureOpen, setFailureOpen] = useState(false);
  // 失敗を通らなくなったら閉じる。次に失敗したとき、閉じた行から始めるため。
  if (preparation?.kind !== "failed" && failureOpen) setFailureOpen(false);
  // 確かめのダイアログが見せるもの。開いている間に状態が替わっても、見せた試みと版だけを承認するため、開いた時点で固定する。
  // 一度開いたら、ダイアログを置いたままにする。開いている間に状態が替わっても、途中で外さないため。
  const [approval, setApproval] = useState<ApprovalSnapshot | null>(null);
  const openApproval = (
    shown: Extract<PreparationSummary, { kind: "awaiting_approval" }>,
  ) => {
    setApproval({
      shown: { preparationId: shown.id, version: shown.version },
      initial: initialApproval(shown),
      claudeMd: shown.draft.claudeMd?.included ?? null,
    });
    dialog.setOpen(true);
  };

  // 大きさは、置く先に合わせる。帯では `sm`、1行の小さな文では `xs` にする。
  // アイコンは付けない。回る矢印は、確かめ直す操作と読み直す操作だけに付ける(docs/ui/products.md の「操作のボタン」)。
  // 操作のボタン。`shown` は画面が見せた試みで、送るのは、その ID と版である。
  // 見せた試みがない「案を作る」だけは、試みを送らない。
  const actionButton = (
    action: PreparationAction,
    size: "sm" | "xs",
    send: () => void,
  ) => (
    <RowActionButton
      size={size}
      pending={pending && acting === action}
      pendingText={PREPARATION_ACTION_TEXTS[action].pending}
      onClick={send}
      aria-label={preparationActionLabel(fullName, action)}
      aria-busy={acting === action || undefined}
    >
      {PREPARATION_ACTION_TEXTS[action].label}
    </RowActionButton>
  );
  const button = (
    action: Exclude<PreparationAction, "draft">,
    size: "sm" | "xs",
    shown: { readonly id: string; readonly version: number },
  ) =>
    actionButton(action, size, () =>
      act(action, { preparationId: shown.id, version: shown.version }),
    );

  return (
    <>
      <AnimatePresence initial={false}>
        {preparation !== null && (
          <HeightReveal key="preparation">
            <RowPresence>
              <StateSwap swapKey={preparation.kind}>
                {preparation.kind === "drafting" && (
                  <RowStatusLine
                    text={
                      preparation.queued
                        ? PREPARATION_QUEUED_TEXT
                        : PREPARATION_DRAFTING_TEXT
                    }
                  />
                )}
                {preparation.kind === "awaiting_approval" && (
                  <RowNotice
                    icon={FileCogIcon}
                    subject={fullName}
                    title={PREPARATION_TITLE}
                    actions={
                      <>
                        {/* ダイアログを閉じた後のフォーカスの目印(`data-preparation-approve`)を持つ。 */}
                        <RowActionButton
                          size="sm"
                          onClick={() => openApproval(preparation)}
                          aria-label={preparationApproveLabel(fullName)}
                          data-preparation-approve={fullName}
                        >
                          {PREPARATION_APPROVE_TEXT}
                        </RowActionButton>
                        {button("redraft", "sm", preparation)}
                        {button("dismiss", "sm", preparation)}
                      </>
                    }
                  >
                    {preparation.notice !== null && (
                      <PreparationNotice notice={preparation.notice} />
                    )}
                    <PreparationDraft draft={preparation.draft} />
                  </RowNotice>
                )}
                {preparation.kind === "verify_queued" && (
                  <RowStatusLine
                    text={PREPARATION_VERIFY_QUEUED_TEXT}
                    actions={button("cancel", "xs", preparation)}
                  />
                )}
                {preparation.kind === "verifying" && (
                  <RowStatusLine text={PREPARATION_VERIFYING_TEXT} />
                )}
                {preparation.kind === "in_review" && (
                  <RowStatusLine
                    text={{
                      key: preparation.prUrl,
                      node: (
                        <ReviewText
                          prNumber={preparation.prNumber}
                          prUrl={preparation.prUrl}
                        />
                      ),
                    }}
                  />
                )}
                {preparation.kind === "done" && (
                  <RowStatusLine
                    text={{
                      key: preparation.prUrl,
                      node: (
                        <DoneText
                          prNumber={preparation.prNumber}
                          prUrl={preparation.prUrl}
                        />
                      ),
                    }}
                  />
                )}
                {preparation.kind === "dismissed" && (
                  <RowStatusLine
                    text={PREPARATION_DISMISSED_TEXT}
                    actions={button("redraft", "xs", preparation)}
                  />
                )}
                {preparation.kind === "config_missing" && (
                  <RowStatusLine
                    text={PREPARATION_CONFIG_MISSING_TEXT}
                    actions={button("redraft", "xs", preparation)}
                  />
                )}
                {preparation.kind === "no_draft" && (
                  <RowStatusLine
                    text={PREPARATION_CONFIG_MISSING_TEXT}
                    actions={actionButton("draft", "xs", draft)}
                  />
                )}
                {preparation.kind === "failed" && (
                  <RowStatusLine
                    text={PREPARATION_FAILED_TEXT}
                    actions={button("redraft", "xs", preparation)}
                    details={{
                      open: failureOpen,
                      onOpenChange: setFailureOpen,
                      body: <FailureDetails failure={preparation} />,
                    }}
                  />
                )}
              </StateSwap>
            </RowPresence>
          </HeightReveal>
        )}
      </AnimatePresence>
      {approval !== null && (
        <ApproveConfigDialog
          scopeId={repository.id}
          snapshot={approval}
          dialog={dialog}
          approve={approve}
          failureText={preparationFailureMessage}
          editsPaths
          // 開く前の「確かめて PR にする」(`data-preparation-approve`)へ戻す。
          opener={`[data-preparation-approve="${CSS.escape(repository.fullName)}"]`}
          // 状態が替わって消えていれば、行のリポジトリのリンクへ移す(docs/ui/products.md の「動きとフォーカス」)。
          // 行もなければ(リポジトリが外されたなど)、本文の見出しへ移す。
          focusFallback={() => {
            focusRowLink(repository.fullName);
            if (isFocusLost(document.activeElement)) focusMainHeading();
          }}
        />
      )}
    </>
  );
}
