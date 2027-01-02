import { type MouseEvent, useEffect, useLayoutEffect, useState } from "react";

import type { RepositorySetup } from "@/client/features/work-items/api/work-items-api";
import {
  useWorkItemLayout,
  WorkItemTabs,
} from "@/client/features/work-items/components/work-item-layout";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFileIntake } from "@/client/features/work-items/hooks/use-file-intake";
import { useWorkItemFormTabs } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import { newTabUrl } from "@/client/features/work-items/lib/markdown-links";
import {
  addControls,
  addInputs,
} from "@/client/features/work-items/lib/work-item-dialog-controls";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import {
  useVisualViewport,
  visibleRangeStyle,
} from "@/client/hooks/use-visual-viewport";
import { isPlainClick } from "@/client/lib/click";
import { IN_VIEW } from "@/client/lib/focus-in-view";
import {
  COMPOSER_PARTS,
  FULL_SCREEN,
  FULL_SCREEN_RANGE,
  PAPER_PARTS,
} from "@/client/lib/full-screen";
import { MAIN_CONTENT_ID } from "@/client/lib/main-content";
import { cn } from "@/client/lib/utils";

const TITLE = "タスクを追加";

// この画面は閉じないので、フォームは閉じる関数を呼ばない。
const STAYS_OPEN = () => undefined;

// 押したリンクを、新しいタブで開く。同じタブで移ると、付けた画像が消えるため。
// リンクの部品より先に受けて止める。止めたクリックでは、リンクの部品は移らない(`MarkdownLink`)。
function openLinkInNewTab(event: MouseEvent) {
  if (!isPlainClick(event) || !(event.target instanceof Element)) return;
  const href = event.target.closest("a[href]")?.getAttribute("href");
  if (href === undefined || href === null) return;
  const url = newTabUrl(href, window.location.href);
  if (url === undefined) return;
  event.preventDefault();
  window.open(url, "_blank", "noopener,noreferrer");
}

// 送信中に閉じようとしたら、ブラウザの確認を出す。
function useConfirmClose(sending: boolean) {
  useEffect(() => {
    if (!sending) return;
    const confirm = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirm);
    return () => window.removeEventListener("beforeunload", confirm);
  }, [sending]);
}

/**
 * タスクの追加の入力だけを出す画面。アプリの枠を持たず、1つのウィンドウで、追加のダイアログと同じ入力を書く。
 *
 * 保存してある下書きから始める。追加に成功したら、「続けて追加」の入切によらず、空に戻してこの画面の中で知らせる。
 * 中身は、追加のダイアログと同じ部品が作る(`useWorkItemLayout`)。枠だけが違い、見出しを h1 にして、「閉じる」を置かない。
 *
 * @param products 生きているプロダクトの一覧。
 * @param setups 登録したリポジトリごとの状態。読めていなければ null。
 */
export function AddWorkItemWindow({
  products,
  setups,
}: {
  products: readonly ProductOption[];
  setups: readonly RepositorySetup[] | null;
}) {
  useDocumentTitle(TITLE);
  const form = useAddWorkItemForm(
    true,
    STAYS_OPEN,
    products,
    undefined,
    setups,
    true,
  );
  const tabs = useWorkItemFormTabs(form);
  const dragging = useFileIntake(true, form.attached.attach);
  const [continuous, setContinuous] = useState(false);
  useConfirmClose(form.saving);
  useEffect(() => form.focusTitle(IN_VIEW), []);
  // 追加か破棄で空に戻したら、次のタスクを「書く」から始める。
  useLayoutEffect(() => tabs.setTab("write"), [form.emptied]);

  const onSave = () => void form.save(true);
  const { sheets, composer, paper, footer, children, onKeyDown } =
    useWorkItemLayout({
      open: true,
      tabs,
      inputs: addInputs(form, products),
      controls: addControls(
        form,
        { checked: continuous, onChange: setContinuous },
        form.discardInPlace,
      ),
      emptied: form.emptied,
      images: { attached: form.attached, dragging },
      onSave,
    });
  const parts = composer === undefined ? PAPER_PARTS : COMPOSER_PARTS;
  const viewport = useVisualViewport(true);

  return (
    <div className="contents" onClickCapture={openLinkInNewTab}>
      <WorkItemTabs tabs={tabs}>
        <main
          id={MAIN_CONTENT_ID}
          className={FULL_SCREEN}
          style={visibleRangeStyle(viewport)}
        >
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              onSave();
            }}
            onKeyDown={onKeyDown}
            className={cn(
              // 広いウィンドウでも、1行を長くしすぎない。
              "mx-auto flex max-w-[52.5rem] flex-col",
              FULL_SCREEN_RANGE,
            )}
          >
            <div className={cn(parts.bar, composer && "justify-end")}>
              <h1 className={composer ? "sr-only" : PAPER_PARTS.title}>
                {TITLE}
              </h1>
              {composer?.actions ?? paper?.actions}
            </div>
            <div className={parts.body}>{children}</div>
            <div className={COMPOSER_PARTS.footer}>{footer}</div>
          </form>
        </main>
        {sheets}
      </WorkItemTabs>
    </div>
  );
}
