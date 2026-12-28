import { AnimatePresence, LayoutGroup, m, useIsPresent } from "motion/react";
import { type ReactNode, type Ref, useEffect, useId, useState } from "react";

import { Phrases } from "@/client/components/phrases";
import { SelectionPill } from "@/client/components/selection-pill";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { Textarea } from "@/client/components/ui/textarea";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import type {
  DescriptionTab,
  DescriptionTabs,
} from "@/client/features/work-items/hooks/use-description-tabs";
import { SELECTION_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const DESCRIPTION_TABS: readonly { value: DescriptionTab; label: string }[] = [
  { value: "write", label: "書く" },
  { value: "preview", label: "プレビュー" },
];

// 説明の入力欄と、プレビューの枠が共有する高さ。切り替えで、下の欄が跳ばないようにする。
// 広い幅(`lg` 以上)では、欄の高さを決める行(`WorkItemFields` の左の列の1fr)いっぱいに伸ばす。
// 2つが同じ行を埋めるので、切り替えでも動かない。下限は、行の高さが足りないときに、入力欄がつぶれない高さである。
// `!` は、手で変えた大きさ(入力欄)と、固定した高さ(プレビュー)の、直書きの値に勝たせるため。
const DESCRIPTION_HEIGHT =
  "max-h-[min(28rem,45dvh)] min-h-40 lg:h-full! lg:max-h-none lg:min-h-56";

/** 説明のプレビューの中身。詳細の画面と同じ `MarkdownBody` で描く。 */
export function DescriptionPreviewBody({ source }: { source: string }) {
  return source.trim() === "" ? (
    <p className="text-sm text-muted-foreground">
      <Phrases text="プレビューする内容がありません。" />
    </p>
  ) : (
    <MarkdownBody source={source} />
  );
}

/**
 * 説明の欄の中の、プレビューの枠。
 *
 * 消える動きの間は inert にして、読み上げに出るタブの中身を1つにする。
 */
function DescriptionPreview({
  ref,
  source,
  height,
}: {
  ref?: Ref<HTMLDivElement>;
  source: string;
  height: number | undefined;
}) {
  const present = useIsPresent();
  // 保存に成功して説明が空に戻っても、消える動きの間は、直前の中身を出したままにする。
  // 空の文に替わると、中身が替わるちらつきになる。プレビューには入力欄がないので、
  // 中身のあった説明が空に戻るのは、入力が消されたときだけである。
  const [lastSource, setLastSource] = useState(source);
  if (source.trim() !== "" && source !== lastSource) setLastSource(source);
  const shown =
    source.trim() === "" && lastSource.trim() !== "" ? lastSource : source;

  return (
    <TabsContent ref={ref} value="preview" forceMount asChild>
      <m.div
        className={cn(
          "col-start-1 row-start-1 overflow-y-auto rounded-md border border-input px-3 py-2 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          DESCRIPTION_HEIGHT,
        )}
        // 高さは入力欄に合わせて固定し、長い中身はこの中でスクロールさせる。
        // Radix が tabIndex=0 を付けるので、Tab で止まる。キーボードでも、この中をスクロールできる。
        // 広い幅では、固定の高さより、行いっぱいの高さ(`DESCRIPTION_HEIGHT` の `!`)が勝つ。
        style={{ height }}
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
 * 説明を書く欄。「書く」と「プレビュー」を切り替えられる。追加と編集のダイアログの欄の組(`WorkItemFields`)が使う。
 *
 * タブの状態とフォーカスの移し先は、`useDescriptionTabs` が持つ。
 * 開き方(`session`)が替わったときは、タブの地とプレビューを作り直し、動かさずに今のタブから始める。
 * 入力欄は作り直さない。取り消し(⌘Z)の履歴と、手で変えた大きさを残すため。
 */
export function DescriptionField({
  tabs,
  session,
  id,
  label,
  value,
  onChange,
  textareaRef,
  invalid,
  describedBy,
  placeholder,
  previewOf,
}: {
  tabs: DescriptionTabs;
  session: number;
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  textareaRef: (element: HTMLTextAreaElement | null) => void;
  invalid: boolean;
  describedBy: string | undefined;
  placeholder: string;
  /** プレビューに出す文を、入力から作る関数。なければ、入力をそのまま出す。追加のダイアログが、保存される説明を見せるために渡す。 */
  previewOf?: ((value: string) => string) | undefined;
}) {
  // 範囲を区切る。同じ部品が2つ描かれても、タブの印を取り合わない。
  const tabsGroupId = useId();
  const { tab } = tabs;
  // 入力欄の囲みが、今の開き方の描画を一度終えたか。
  // 開き直した描画では、プレビューから「書く」へ戻る不透明度の動きを、時間 0 にする。
  const [settledSession, setSettledSession] = useState(session);
  useEffect(() => {
    setSettledSession(session);
  }, [session]);
  const reopened = settledSession !== session;

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (next === "write" || next === "preview") tabs.changeTab(next);
      }}
      className="gap-2 lg:min-h-0 lg:flex-1"
    >
      <div className="flex items-center justify-between gap-3">
        {label}
        {/* 開き方ごとに作り直し、名前も替える。同じ名前のままだと、前の開き方の地から滑って移るため。 */}
        <LayoutGroup key={session} id={`${tabsGroupId}-${session}`}>
          <TabsList
            aria-label="説明の表示"
            className="group-data-[orientation=horizontal]/tabs:h-8"
          >
            {DESCRIPTION_TABS.map(({ value: tabValue, label: tabLabel }) => (
              <TabsTrigger
                key={tabValue}
                value={tabValue}
                ref={tabValue === "preview" ? tabs.previewTabRef : undefined}
                // 選ばれた地は SelectionPill が持つ。ui の既定の地と影は消す。
                className="isolate px-3 text-[13px] group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none data-[state=active]:bg-transparent dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent"
              >
                {tab === tabValue && (
                  <SelectionPill
                    layoutId="description-tab-selection"
                    // 項目の 1px の透明な枠の外まで広げ、種別の選択の地と同じ大きさにする。
                    className="-inset-px"
                  />
                )}
                {tabLabel}
              </TabsTrigger>
            ))}
          </TabsList>
        </LayoutGroup>
      </div>
      {/* 不透明度だけで入れ替える。高さの動きは付けない。 */}
      {/* 消える中身は流れから外す(popLayout)。高さは、切り替えの最初に新しい中身の高さへ移る。 */}
      {/* 列の幅を 1fr に絞る。auto だと、折り返せない長い行が列を押し広げる。 */}
      {/* 広い幅では、行の高さを、残りの高さ(1fr)にする。 */}
      <div className="relative grid grid-cols-[minmax(0,1fr)] lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]">
        {/* 入力欄は、プレビュー中も外さない。外すと、取り消し(⌘Z)の履歴と、手で変えた大きさが失われる。 */}
        <TabsContent value="write" forceMount asChild>
          <m.div
            className={cn(
              "col-start-1 row-start-1",
              tab === "preview" && tabs.writeFaded && "hidden",
            )}
            // Radix は中身に tabIndex=0 を付ける。囲みは見えない枠なので、Tab の止まり先から外す。
            tabIndex={-1}
            // 隠れている間は、フォーカスも読み上げも受けない。
            inert={tab !== "write"}
            initial={false}
            animate={{ opacity: tab === "write" ? 1 : 0 }}
            transition={reopened ? { duration: 0 } : SELECTION_FADE}
            onAnimationComplete={() => tabs.setWriteFaded(tab !== "write")}
          >
            <Textarea
              id={id}
              ref={textareaRef}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              placeholder={placeholder}
              // 広い幅では、欄の高さを行が決めるので、手で大きさを変えられない。つまみ(resize)は出さない。
              // 手で変えた大きさは、直書きの width と height として残る。狭い幅で変えてから広い幅へ移っても、
              // 古い大きさが残らないよう、`!` で行いっぱいの大きさを勝たせる。
              className={cn(
                DESCRIPTION_HEIGHT,
                "lg:field-sizing-fixed lg:w-full! lg:resize-none",
              )}
            />
          </m.div>
        </TabsContent>
        <AnimatePresence key={session} initial={false} mode="popLayout">
          {tab === "preview" && (
            <DescriptionPreview
              key="preview"
              source={previewOf?.(value) ?? value}
              height={tabs.previewHeight}
            />
          )}
        </AnimatePresence>
      </div>
    </Tabs>
  );
}
