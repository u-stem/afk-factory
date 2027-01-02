import { AnimatePresence, LayoutGroup, m, useIsPresent } from "motion/react";
import { useId, useState } from "react";

import { PlainTextarea } from "@/client/components/plain-textarea";
import { SelectionPill } from "@/client/components/selection-pill";
import {
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { WrappedText } from "@/client/components/wrapped-text";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import type {
  DescriptionTab,
  DescriptionTabs,
} from "@/client/features/work-items/hooks/use-description-tabs";
import { descriptionHint } from "@/client/features/work-items/lib/description-hint";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { SELECTION_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { FIELD_LABELS } from "@/shared/work-item-labels";

const DESCRIPTION_TABS: readonly { value: DescriptionTab; label: string }[] = [
  { value: "write", label: "書く" },
  { value: "preview", label: "プレビュー" },
];

/**
 * タスクの説明を、枠なしで書く欄。空の間は、書くことの案内を薄く出す。
 *
 * 残りの高さを使う。空いている所のどこを押しても、書き始められるようにするため。
 *
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param className 置く所に合わせた余白。
 */
export function DescriptionField({
  inputs: { values, errors, elements, onDescriptionChange },
  errorId,
  className,
}: {
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
  className?: string;
}) {
  const invalid = errors.fields.description !== undefined;
  return (
    <PlainTextarea
      ref={(textarea) => {
        elements.description = textarea;
      }}
      aria-label={FIELD_LABELS.description}
      placeholder={descriptionHint(values.kind)}
      value={values.description}
      onChange={(event) => onDescriptionChange(event.target.value)}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId("description") : undefined}
      className={cn(
        "min-h-24 shrink-0 grow basis-auto text-read leading-relaxed",
        className,
      )}
    />
  );
}

/** 説明のプレビューの中身。詳細の画面と同じ `MarkdownBody` で描く。 */
export function DescriptionPreviewBody({ source }: { source: string }) {
  return source.trim() === "" ? (
    <p className="text-sm text-muted-foreground">
      <WrappedText text="プレビューする内容がありません。" />
    </p>
  ) : (
    <MarkdownBody source={source} />
  );
}

/**
 * 説明を書く欄の上に重ねる、プレビューの面。`className` の範囲に出し、長い中身は、この中で流す。
 * 地を塗って、下の書く欄を隠す。書く欄の側は動かさないので、入れ替わりは、この面の不透明度だけで見せられる。
 *
 * 消える動きの間は inert にして、読み上げに出るタブの中身を1つにする。
 */
export function DescriptionPreviewPanel({
  source,
  className,
}: {
  source: string;
  className: string;
}) {
  const present = useIsPresent();
  // 保存に成功して説明が空に戻っても、消える動きの間は、直前の中身を出したままにする。
  // 空の文に替わると、中身が替わるちらつきになる。
  const [lastSource, setLastSource] = useState(source);
  if (source.trim() !== "" && source !== lastSource) setLastSource(source);
  const shown = source.trim() === "" && !present ? lastSource : source;

  return (
    // Radix が tabIndex=0 を付けるので、Tab で止まり、キーボードでも流せる。
    <TabsContent value="preview" forceMount asChild>
      <m.div
        className={cn(
          "bg-background outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
          className,
        )}
        inert={!present}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={SELECTION_FADE}
      >
        <DescriptionPreviewBody source={shown} />
      </m.div>
    </TabsContent>
  );
}

/**
 * 「書く」と「プレビュー」の切り替え。説明が空の間は、見せるものがないので、出さない。
 *
 * 出入りは、不透明度だけで動かす。
 *
 * @param show 出すか。
 * @param session 開いた回数。開き方ごとに作り直し、前の開き方の地が滑って戻るのを見せない。
 */
export function DescriptionSwitch({
  tabs: { tab, previewTabRef },
  show,
  session,
}: {
  tabs: DescriptionTabs;
  show: boolean;
  session: number;
}) {
  // 範囲を区切る。同じ部品が2つ描かれても、タブの印を取り合わない。
  const groupId = useId();
  return (
    <AnimatePresence key={session} initial={false}>
      {show && (
        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, pointerEvents: "none" }}
          transition={SELECTION_FADE}
        >
          <LayoutGroup id={`${groupId}-${session}`}>
            <TabsList
              aria-label="説明の表示"
              // 出入りしても、上の帯の高さを変えない。
              // ダイアログは枠(`Tabs`)の外に描かれるが、入力だけの画面は中に描くので、枠の中だけで効く既定の高さも替える。
              className="h-7 p-0.5 group-data-[orientation=horizontal]/tabs:h-7"
            >
              {DESCRIPTION_TABS.map(({ value, label }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  ref={value === "preview" ? previewTabRef : undefined}
                  // 選ばれた地は SelectionPill が持つ。ui の既定の地と影は消す。
                  className="isolate h-full px-2.5 py-0 text-note group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none data-[state=active]:bg-transparent dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent"
                >
                  {tab === value && (
                    <SelectionPill
                      layoutId="description-tab-selection"
                      // 項目の 1px の透明な枠の外まで広げる。
                      className="-inset-px"
                    />
                  )}
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </LayoutGroup>
        </m.div>
      )}
    </AnimatePresence>
  );
}
