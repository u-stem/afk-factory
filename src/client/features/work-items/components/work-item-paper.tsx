import { AnimatePresence } from "motion/react";

import { TabsContent } from "@/client/components/ui/tabs";
import { AttachedImagesList } from "@/client/features/work-items/components/attached-images";
import {
  DescriptionField,
  DescriptionPreviewPanel,
} from "@/client/features/work-items/components/description-field";
import { TitleField } from "@/client/features/work-items/components/title-field";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { cn } from "@/client/lib/utils";

// 書く欄とプレビューを、同じ範囲に重ねる。切り替えても、まわりは動かない。
const PANEL = "absolute inset-0 overflow-y-auto overscroll-contain px-6 pt-2";

/**
 * スマホでない幅の入力の窓の本文。題と説明を、枠なしで、1枚の紙のように書く。
 *
 * 題は上に留め、説明だけを流す。長い説明を書いていても、何のタスクかが見えるようにするため。
 * 流れる文は、題の下で、地の色へ溶かす。下は、札の並び(`PaperChips`)が溶かす。
 * 書く欄は、プレビュー中も外さず、上に重ねた面で隠す。外すと、取り消し(⌘Z)の履歴と、流した位置が失われる。
 *
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param images 付けている画像と、ファイルを運んでいる途中か。画像を付けられない画面(編集)では undefined。
 */
export function WorkItemPaper({
  inputs,
  tabs,
  errorId,
  images,
}: {
  inputs: WorkItemInputs;
  tabs: DescriptionTabs;
  errorId: (field: ErrorField) => string;
  images:
    | { readonly attached: AttachedImages; readonly dragging: boolean }
    | undefined;
}) {
  const { values, session, previewOf, questionLockedNote } = inputs;
  const { tab } = tabs;
  return (
    <>
      <div className="relative z-10 shrink-0 px-6 pt-1 pb-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-linear-to-b after:from-background after:to-transparent">
        <TitleField
          inputs={inputs}
          errorId={errorId}
          onEnter={() => tabs.showTab("write")}
          className="text-xl leading-snug font-bold"
        />
      </div>
      {questionLockedNote === undefined && (
        <div
          className={cn(
            "relative min-h-0 flex-1 outline-2 -outline-offset-8 outline-transparent transition-[outline-color] outline-dashed",
            images?.dragging === true && "outline-ring",
          )}
        >
          <TabsContent value="write" forceMount asChild>
            <div
              className={cn(PANEL, "scroll-pb-6 pb-6")}
              // Radix は中身に tabIndex=0 を付ける。囲みは見えない枠なので、Tab の止まり先から外す。
              tabIndex={-1}
              // 隠れている間は、フォーカスも読み上げも受けない。
              inert={tab !== "write"}
            >
              <div className="flex min-h-full flex-col">
                <DescriptionField inputs={inputs} errorId={errorId} />
                {images !== undefined && (
                  <AttachedImagesList
                    key={`images-${session}`}
                    attached={images.attached}
                  />
                )}
              </div>
            </div>
          </TabsContent>
          <AnimatePresence key={session} initial={false}>
            {tab === "preview" && (
              <DescriptionPreviewPanel
                key="preview"
                source={previewOf?.(values.description) ?? values.description}
                className={cn(PANEL, "pb-6")}
              />
            )}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}
