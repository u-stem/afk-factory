import { CircleCheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { AnimatePresence, LayoutGroup, m, useIsPresent } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Phrases } from "@/client/components/phrases";
import { Shortcut } from "@/client/components/shortcut";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { Textarea } from "@/client/components/ui/textarea";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import { SelectionPill } from "@/client/features/work-items/components/selection-pill";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import {
  addedMessage,
  isBlankForm,
} from "@/client/features/work-items/lib/add-form";
import { firstErrorField } from "@/client/features/work-items/lib/form-errors";
import {
  isComposing,
  isPlainEnter,
  isPreviewShortcut,
  isSaveShortcut,
} from "@/client/features/work-items/lib/keyboard";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useVisualViewport } from "@/client/features/work-items/hooks/use-visual-viewport";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  CHECK_SPRING,
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { cn } from "@/client/lib/utils";

// ui の DialogContent の基本のクラスから、CSS の動き(animate-*、fade-*、zoom-*、duration-200)を除いたもの。
// 開閉は motion で動かすため、CSS の動きが重ならないようにする。
const DIALOG_CONTENT_BASE =
  "fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none sm:max-w-lg";

type ViewportStyle = Record<`--${string}`, string>;

type DescriptionTab = "write" | "preview";

const DESCRIPTION_TABS: readonly { value: DescriptionTab; label: string }[] = [
  { value: "write", label: "書く" },
  { value: "preview", label: "プレビュー" },
];

// 説明の入力欄と、プレビューの枠が共有する高さ。切り替えで、下の欄が跳ばないようにする。
const DESCRIPTION_HEIGHT = "max-h-[min(28rem,45dvh)] min-h-40";

/**
 * 説明のプレビュー。詳細の画面と同じ `MarkdownBody` で描く。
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
        style={{ height }}
        inert={!present}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={SELECTION_FADE}
      >
        {shown.trim() === "" ? (
          <p className="text-sm text-muted-foreground">
            <Phrases text="プレビューする内容がありません。" />
          </p>
        ) : (
          <MarkdownBody source={shown} />
        )}
      </m.div>
    </TabsContent>
  );
}

/** 欄の下のエラー。高さごと出し入れして、下の欄を滑らかに押し下げる。 */
function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {message !== undefined && (
        // 文が別の文に替わるときは、箱を残して文字だけが替わる。
        <m.div
          className="overflow-hidden"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
        >
          {/* 欄との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
          <p id={id} className="pt-2 text-[13px] text-destructive">
            {message}
          </p>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 作業項目を追加するダイアログ。一覧の右上のボタンか、コマンドパレットから開く。
 *
 * 保存したら閉じる。「続けて追加」がオンのときは、開いたまま入力を空に戻し、続けて次の項目を書けるようにする。
 * 「続けて追加」は、開くたびにオフから始める。
 * スマホの幅では画面いっぱいに広げ、保存ボタンをキーボードの上の下端に固定する。
 */
export function AddWorkItemDialog() {
  const { open, setOpen, restoreFocus, focusRequests } = useAddWorkItemDialog();
  const form = useAddWorkItemForm(open, () => setOpen(false));
  const { open: paletteOpen } = useCommandPalette();
  const viewport = useVisualViewport(open);
  const id = useId();
  const titleId = `${id}-title`;
  const continuousId = `${id}-continuous`;
  const kindLabelId = `${id}-kind`;
  const descriptionId = `${id}-description`;
  const errorId = (field: string) => `${id}-${field}-error`;
  const { values, errors, notice, elements } = form;
  // 知らせかエラーが出ているか。狭い幅では、1行目の高さがこれで決まる。
  const hasMessage = notice !== undefined || errors.form !== undefined;
  const { focusTitle } = form;
  const handledRequests = useRef(focusRequests);
  // 開いたまま「項目を追加」を選ばれたときは、パレットが閉じた後に、タイトルへ移す。
  useEffect(() => {
    if (paletteOpen || focusRequests === handledRequests.current) return;
    handledRequests.current = focusRequests;
    focusTitle();
  });
  // 説明の欄で選ばれているタブ。
  const [tab, setTab] = useState<DescriptionTab>("write");
  // 「続けて追加」。覚えずに、開くたびにオフから始める。
  const [continuous, setContinuous] = useState(false);
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりにタイトルへ移す。
    if (mounted.current) {
      focusTitle();
      setTab("write");
      setContinuous(false);
    }
    mounted.current = true;
    // 開閉が変わったときだけ動かす。focusTitle は描画のたびに作り直されるので、依存に入れない。
  }, [open]);
  const apple = isApplePlatform(navigator.userAgent);
  const reduceMotion = usePrefersReducedMotion();

  // 範囲を区切る。同じ部品が2つ描かれても、タブの印を取り合わない。
  const tabsGroupId = useId();
  // プレビューの枠の高さ。「プレビュー」へ移る瞬間の入力欄の高さに固定する。
  const [previewHeight, setPreviewHeight] = useState<number | undefined>(
    undefined,
  );
  // 「書く」の入力欄が、消える動きを終えたか。終えたら、レイアウトからも外す。
  const [writeFaded, setWriteFaded] = useState(false);
  const previewTabRef = useRef<HTMLButtonElement | null>(null);
  // 切り替えが描かれた後に、フォーカスを置く先。「書く」は入力欄、「プレビュー」はタブ。
  const focusAfterSwitch = useRef<DescriptionTab | undefined>(undefined);

  const focusDescriptionTarget = (target: DescriptionTab) => {
    if (target === "preview") {
      previewTabRef.current?.focus();
      return;
    }
    const textarea = elements.description;
    if (textarea === null) return;
    textarea.focus();
    // 文字の末尾にカーソルを置く。
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  };

  const changeTab = (next: DescriptionTab) => {
    if (next === "preview") setWriteFaded(false);
    if (next === "preview" && elements.description !== null) {
      // 入力欄の高さは、中身で決まる(field-sizing)。transform に影響されない used value を読む。
      const height = Number.parseFloat(
        getComputedStyle(elements.description).height,
      );
      // 測れなかったときは、固定しない(NaN を style に渡さない)。
      setPreviewHeight(Number.isFinite(height) ? height : undefined);
    }
    setTab(next);
  };

  const showTab = (next: DescriptionTab) => {
    if (next === tab) {
      focusDescriptionTarget(next);
      return;
    }
    focusAfterSwitch.current = next;
    changeTab(next);
  };

  // プレビュー中の入力欄は inert で、フォーカスを受けない。inert が外れるのは「書く」へ戻る描画なので、
  // その描画が終わってから移す。「プレビュー」のタブへ移すときも、同じ描画の後にそろえる。
  useLayoutEffect(() => {
    const target = focusAfterSwitch.current;
    if (target === undefined) return;
    focusAfterSwitch.current = undefined;
    focusDescriptionTarget(target);
  }, [tab]);

  // 保存に成功したら、次の項目を「書く」から始める。
  useLayoutEffect(() => {
    if (notice !== undefined) setTab("write");
  }, [notice]);

  // 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。プレビュー中は入力欄が隠れていて、エラーの赤い枠も見えない。
  // フォーカスの移動は form 側が先に試すが、隠れた入力欄は受けない(inert)。戻して inert が外れた描画の後に、ここで移す。
  useLayoutEffect(() => {
    if (tab === "write" || errors.fields.description === undefined) return;
    focusAfterSwitch.current =
      firstErrorField(errors) === "description" ? "write" : undefined;
    setTab("write");
    // 保存の失敗ごとに一度だけ動かす。tab は、失敗のたびの判断に使うだけである。
  }, [form.failures]);

  // スマホの幅のときだけ、CSS がこの値で高さと位置を決める。
  const style: ViewportStyle =
    viewport === undefined
      ? {}
      : {
          "--viewport-height": `${viewport.height}px`,
          "--viewport-top": `${viewport.top}px`,
        };

  const describedBy = (field: "title" | "kind" | "description") =>
    errors.fields[field] === undefined ? undefined : errorId(field);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* 閉じたときは、AnimatePresence が閉じる動きを終えてから外す。Radix の onCloseAutoFocus は外れたときに呼ばれる。 */}
      <AnimatePresence
        onExitComplete={() => {
          mounted.current = false;
        }}
      >
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.2, ease: EASE_OUT },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.15, ease: EASE_OUT },
                }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                form.focusTitle();
              }}
              onCloseAutoFocus={(event) => {
                // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。開く前の要素へ自分で戻す。
                event.preventDefault();
                // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
                // 破棄した入力も、ここで空に戻る。
                form.resetAfterClose();
                // 開き直したときは、「書く」から始める。閉じる動きの途中で替えると、中身が入れ替わって見える。
                setTab("write");
                setContinuous(false);
                restoreFocus();
              }}
              onEscapeKeyDown={(event) => {
                // 変換を取り消す Esc で、ダイアログを閉じない。
                if (isComposing(event)) event.preventDefault();
              }}
            >
              <m.div
                style={style}
                // 縦に中央寄せだと、エラーの文が出るたびにダイアログ全体が上下に動く。上端を固定する。
                // スマホの幅では、見えている範囲いっぱいに広げる。
                // Tailwind の translate-* は CSS の translate を、motion は transform を使うので、両方が効く。
                className={cn(
                  DIALOG_CONTENT_BASE,
                  "flex flex-col gap-0 p-0 sm:top-[8vh] sm:max-h-[84vh] sm:max-w-xl sm:translate-y-0 max-sm:top-[var(--viewport-top,0px)] max-sm:left-0 max-sm:h-[var(--viewport-height,100dvh)] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0",
                )}
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{
                  opacity: 1,
                  scale: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  // 動きを減らす設定では、motion は大きさを動かさずに終わりの値へすぐ移す。
                  // 閉じ始めに一瞬で縮んで見えないよう、大きさを変えない。
                  ...(reduceMotion ? {} : { scale: 0.98 }),
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <form
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    void form.save(continuous);
                  }}
                  onKeyDown={(event) => {
                    const native = event.nativeEvent;
                    if (!paletteOpen && isPreviewShortcut(native, apple)) {
                      // このフォームの中でだけ効く。ブラウザの既定の動作は止めるが、
                      // ブラウザが先に取るキー(Firefox の ⌘ + Shift + P など)は止められないことがある。
                      event.preventDefault();
                      showTab(tab === "write" ? "preview" : "write");
                      return;
                    }
                    if (!isSaveShortcut(native, apple, paletteOpen)) return;
                    event.preventDefault();
                    void form.save(continuous);
                  }}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <div className="flex items-start gap-3 px-6 pt-5 pb-4">
                    <div className="grid min-w-0 flex-1 gap-1.5">
                      <DialogTitle className="text-lg leading-tight font-semibold">
                        作業項目を追加
                      </DialogTitle>
                      <DialogDescription>
                        質問されなくても進められるように書きます。
                      </DialogDescription>
                    </div>
                    <DialogClose asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="閉じる"
                        className="-mt-1 -mr-2 shrink-0 text-muted-foreground"
                      >
                        <XIcon />
                      </Button>
                    </DialogClose>
                  </div>

                  <div className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto px-6 pt-1 pb-6">
                    <div>
                      <div className="grid gap-2">
                        <Label htmlFor={titleId}>タイトル</Label>
                        <Input
                          id={titleId}
                          ref={(input) => {
                            elements.title = input;
                          }}
                          value={values.title}
                          onChange={(event) =>
                            form.setTitle(event.target.value)
                          }
                          onKeyDown={(event) => {
                            const native = event.nativeEvent;
                            if (event.key !== "Enter" || isComposing(native))
                              return;
                            // Enter で保存しない(フォームの暗黙の送信を止める)。説明の欄へ移る。
                            event.preventDefault();
                            if (!isPlainEnter(native)) return;
                            if (tab === "write") elements.description?.focus();
                            else showTab("write");
                          }}
                          aria-invalid={
                            errors.fields.title !== undefined || undefined
                          }
                          aria-describedby={describedBy("title")}
                          enterKeyHint="next"
                          autoComplete="off"
                          placeholder="例: パスワードを再設定できるようにする"
                        />
                      </div>
                      <FieldError
                        id={errorId("title")}
                        message={errors.fields.title}
                      />
                    </div>

                    <div>
                      <div className="grid gap-2">
                        <span
                          id={kindLabelId}
                          className="text-sm leading-none font-medium"
                        >
                          種別
                        </span>
                        <KindPicker
                          ref={(group) => {
                            elements.kind = group;
                          }}
                          value={values.kind}
                          onChange={form.setKind}
                          labelledBy={kindLabelId}
                          errorId={describedBy("kind")}
                        />
                      </div>
                      <FieldError
                        id={errorId("kind")}
                        message={errors.fields.kind}
                      />
                    </div>

                    <div>
                      <Tabs
                        value={tab}
                        onValueChange={(value) => {
                          if (value === "write" || value === "preview")
                            changeTab(value);
                        }}
                        className="gap-2"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <Label htmlFor={descriptionId}>
                            説明
                            <span className="font-normal text-muted-foreground">
                              任意
                            </span>
                          </Label>
                          <LayoutGroup id={tabsGroupId}>
                            <TabsList
                              aria-label="説明の表示"
                              className="group-data-[orientation=horizontal]/tabs:h-8"
                            >
                              {DESCRIPTION_TABS.map(({ value, label }) => (
                                <TabsTrigger
                                  key={value}
                                  value={value}
                                  ref={
                                    value === "preview"
                                      ? previewTabRef
                                      : undefined
                                  }
                                  // 選ばれた地は SelectionPill が持つ。ui の既定の地と影は消す。
                                  className="isolate px-3 text-[13px] group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none data-[state=active]:bg-transparent dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent"
                                >
                                  {tab === value && (
                                    <SelectionPill
                                      layoutId="description-tab-selection"
                                      // 項目の 1px の透明な枠の外まで広げ、種別の選択の地と同じ大きさにする。
                                      className="-inset-px"
                                    />
                                  )}
                                  {label}
                                </TabsTrigger>
                              ))}
                            </TabsList>
                          </LayoutGroup>
                        </div>
                        {/* 不透明度だけで入れ替える。高さの動きは付けない。 */}
                        {/* 消える中身は流れから外す(popLayout)。高さは、切り替えの最初に新しい中身の高さへ移る。 */}
                        {/* 列の幅を 1fr に絞る。auto だと、折り返せない長い行が列を押し広げる。 */}
                        <div className="relative grid grid-cols-[minmax(0,1fr)]">
                          {/* 入力欄は、プレビュー中も外さない。外すと、取り消し(⌘Z)の履歴と、手で変えた大きさが失われる。 */}
                          <TabsContent value="write" forceMount asChild>
                            <m.div
                              className={cn(
                                "col-start-1 row-start-1",
                                tab === "preview" && writeFaded && "hidden",
                              )}
                              // Radix は中身に tabIndex=0 を付ける。囲みは見えない枠なので、Tab の止まり先から外す。
                              tabIndex={-1}
                              // 隠れている間は、フォーカスも読み上げも受けない。
                              inert={tab !== "write"}
                              initial={false}
                              animate={{ opacity: tab === "write" ? 1 : 0 }}
                              transition={SELECTION_FADE}
                              onAnimationComplete={() =>
                                setWriteFaded(tab !== "write")
                              }
                            >
                              <Textarea
                                id={descriptionId}
                                ref={(textarea) => {
                                  elements.description = textarea;
                                }}
                                value={values.description}
                                onChange={(event) =>
                                  form.setDescription(event.target.value)
                                }
                                aria-invalid={
                                  errors.fields.description !== undefined ||
                                  undefined
                                }
                                aria-describedby={describedBy("description")}
                                placeholder="背景、やってほしいこと、完了の条件など。Markdown で書けます。"
                                className={DESCRIPTION_HEIGHT}
                              />
                            </m.div>
                          </TabsContent>
                          <AnimatePresence initial={false} mode="popLayout">
                            {tab === "preview" && (
                              <DescriptionPreview
                                key="preview"
                                source={values.description}
                                height={previewHeight}
                              />
                            )}
                          </AnimatePresence>
                        </div>
                      </Tabs>
                      <FieldError
                        id={errorId("description")}
                        message={errors.fields.description}
                      />
                    </div>
                  </div>

                  {/* 狭い幅では、知らせとエラーを1行目に、操作を2行目に置く。知らせの幅が足りなくなるため。 */}
                  <div className="relative flex items-center gap-3 border-t border-border px-6 py-3 max-sm:flex-wrap max-sm:gap-y-0">
                    {/* 消える「破棄」を流れから外す。右の文が、消え終わるのを待たずに滑り始められる。 */}
                    <AnimatePresence initial={false} mode="popLayout">
                      {!isBlankForm(values) && (
                        <Button
                          asChild
                          variant="ghost"
                          disabled={form.saving}
                          onClick={() => {
                            // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
                            form.discard();
                            setOpen(false);
                          }}
                          className={cn(
                            "-ml-4 shrink-0 text-muted-foreground",
                            MOTION_BUTTON_TRANSITION,
                          )}
                        >
                          <m.button
                            type="button"
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            // 消える間は押せないようにする。
                            exit={{
                              opacity: 0,
                              // 動きを減らす設定では、一瞬で縮んで見えないよう、大きさを変えない。
                              ...(reduceMotion ? {} : { scale: 0.96 }),
                              pointerEvents: "none",
                            }}
                            transition={SELECTION_FADE}
                            {...tapMotion(reduceMotion)}
                          >
                            破棄
                          </m.button>
                        </Button>
                      )}
                    </AnimatePresence>
                    {/* 左の「破棄」が出入りして幅が変わるとき、文が飛ばずに滑って移るよう、位置だけを動かす。 */}
                    <m.div
                      layout="position"
                      transition={SELECTION_SLIDE}
                      className="min-w-0 flex-1 text-sm max-sm:order-first max-sm:basis-full"
                    >
                      {/* 狭い幅の1行目は、知らせもエラーもないあいだ、高さ 0 に畳む。出入りは、高さごと動かす。 */}
                      {/* 広い幅では、操作と同じ行に置くので、高さを動かさない(CSS で auto に固定する)。 */}
                      {/* 下の操作はダイアログの下端に固定されているので、1行目が出入りしても動かない。 */}
                      <m.div
                        className="max-sm:overflow-hidden sm:h-auto!"
                        initial={false}
                        animate={{ height: hasMessage ? "auto" : 0 }}
                        transition={{ duration: 0.2, ease: EASE_OUT }}
                      >
                        {/* 下の操作との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
                        <div className="max-sm:pb-2">
                          {/* 読み上げに伝える領域は、知らせる前から置いておく。畳んでいても外さない。 */}
                          <p
                            role="status"
                            className="truncate text-muted-foreground"
                          >
                            {/* 知らせが続けて替わるときは、前の文が消えてから新しい文を出す。並んで見える間に、位置が飛ぶのを防ぐ。 */}
                            <AnimatePresence initial={false} mode="wait">
                              {notice !== undefined && (
                                <m.span
                                  key={notice.id}
                                  className="inline-flex max-w-full items-center gap-1.5"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.2, ease: EASE_OUT }}
                                >
                                  <m.span
                                    className="inline-flex shrink-0"
                                    initial={{ scale: 0 }}
                                    animate={{ scale: 1 }}
                                    transition={CHECK_SPRING}
                                  >
                                    <CircleCheckIcon className="size-4 text-primary-text" />
                                  </m.span>
                                  <span className="truncate">
                                    {addedMessage(notice.title)}
                                  </span>
                                </m.span>
                              )}
                            </AnimatePresence>
                          </p>
                          <p role="alert" className="text-destructive">
                            {errors.form !== undefined && (
                              <span key={form.failures}>{errors.form}</span>
                            )}
                          </p>
                        </div>
                      </m.div>
                    </m.div>
                    {/* 「追加」は、切り替えとの並びの右端に置く。左の「破棄」が出入りしても、動かない。 */}
                    <div className="ml-auto flex shrink-0 items-center gap-3">
                      <Label
                        htmlFor={continuousId}
                        className="cursor-pointer gap-2 whitespace-nowrap text-muted-foreground"
                      >
                        <Switch
                          id={continuousId}
                          size="sm"
                          checked={continuous}
                          onCheckedChange={setContinuous}
                        />
                        続けて追加
                      </Label>
                      <Button
                        asChild
                        className={cn(
                          "relative shrink-0",
                          MOTION_BUTTON_TRANSITION,
                        )}
                      >
                        <m.button
                          type="submit"
                          {...tapMotion(reduceMotion)}
                          aria-busy={form.saving || undefined}
                        >
                          {/* 保存が続く間は、文字を不透明度 0 にするだけにする。幅が残るので、ボタンの幅が変わらない。 */}
                          <m.span
                            className="inline-flex items-center gap-2"
                            initial={false}
                            animate={{ opacity: form.pending ? 0 : 1 }}
                            transition={SELECTION_FADE}
                          >
                            追加
                            <span
                              aria-hidden="true"
                              className="max-sm:hidden [&_[data-slot=kbd]]:bg-primary-foreground/15 [&_[data-slot=kbd]]:text-primary-foreground"
                            >
                              <Shortcut letter="↵" />
                            </span>
                          </m.span>
                          {/* 見えない文字は読み上げに残るので、保存中であることを足して伝える。 */}
                          {form.pending && (
                            <span className="sr-only"> 保存中</span>
                          )}
                          <AnimatePresence initial={false}>
                            {form.pending && (
                              <m.span
                                aria-hidden="true"
                                className="absolute inset-0 grid place-items-center"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={SELECTION_FADE}
                              >
                                <Loader2Icon className="size-4 animate-spin" />
                              </m.span>
                            )}
                          </AnimatePresence>
                        </m.button>
                      </Button>
                    </div>
                  </div>
                </form>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
