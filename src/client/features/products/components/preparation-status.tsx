import { FileCogIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useState } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type {
  PreparationAction,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { PreparationDraft } from "@/client/features/products/components/preparation-draft";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import { RowNotice } from "@/client/features/products/components/row-notice";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { usePreparation } from "@/client/features/products/hooks/use-preparation";
import {
  draftFailureText,
  PREPARATION_DISMISSED_TEXT,
  PREPARATION_DRAFTING_TEXT,
  PREPARATION_FAILED_TEXT,
  PREPARATION_QUEUED_TEXT,
  PREPARATION_TITLE,
  preparationActionLabel,
} from "@/client/features/products/lib/preparation-text";

// 操作のボタンの文と、送っている間に読み上げに足す文。
const ACTION_TEXTS = {
  redraft: { label: "作り直す", pending: "作り直しを頼んでいます" },
  dismiss: { label: "やめる", pending: "やめています" },
} as const satisfies Record<
  PreparationAction,
  { readonly label: string; readonly pending: string }
>;

/**
 * 登録済みのリポジトリの行の下に出す、リポジトリの準備の状態。
 *
 * 案を作っている間と、その順番を待つ間は、1行の小さな文を出す。
 * 承認待ちは、帯(`RowNotice`)に案を読むだけで出し、「作り直す」(先頭)と「やめる」を置く。
 * やめたときは、文と「作り直す」を出す。
 * 失敗は、文と「作り直す」を出し、文を押すと理由が開く。「作り直す」は閉じていても出す。
 * 済みと、試みがないときは、何も出さない。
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
  const { act, acting, pending } = usePreparation(productId, repository);
  const [failureOpen, setFailureOpen] = useState(false);
  // 失敗を通らなくなったら閉じる。次に失敗したとき、閉じた行から始めるため。
  if (preparation?.kind !== "failed" && failureOpen) setFailureOpen(false);

  // 大きさは、置く先に合わせる。帯では `sm`、1行の小さな文では `xs` にする。
  // アイコンは付けない。回る矢印は、確かめ直す操作と読み直す操作だけに付ける(docs/ui/products.md の「操作のボタン」)。
  const button = (
    action: PreparationAction,
    size: "sm" | "xs",
    // 画面が見せた試み。送るのは、その ID と版である。
    shown: { readonly id: string; readonly version: number },
  ) => (
    <RowActionButton
      size={size}
      pending={pending && acting === action}
      pendingText={ACTION_TEXTS[action].pending}
      onClick={() =>
        act(action, { preparationId: shown.id, version: shown.version })
      }
      aria-label={preparationActionLabel(fullName, action)}
      aria-busy={acting === action || undefined}
    >
      {ACTION_TEXTS[action].label}
    </RowActionButton>
  );

  return (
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
                      {button("redraft", "sm", preparation)}
                      {button("dismiss", "sm", preparation)}
                    </>
                  }
                >
                  <PreparationDraft draft={preparation.draft} />
                </RowNotice>
              )}
              {preparation.kind === "dismissed" && (
                <RowStatusLine
                  text={PREPARATION_DISMISSED_TEXT}
                  actions={button("redraft", "xs", preparation)}
                />
              )}
              {preparation.kind === "failed" && (
                <RowStatusLine
                  text={PREPARATION_FAILED_TEXT}
                  actions={button("redraft", "xs", preparation)}
                  details={{
                    open: failureOpen,
                    onOpenChange: setFailureOpen,
                    body: (
                      <p>
                        <Phrases
                          text={draftFailureText(preparation.failureKind)}
                        />
                      </p>
                    ),
                    note: null,
                    actions: null,
                  }}
                />
              )}
            </StateSwap>
          </RowPresence>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
