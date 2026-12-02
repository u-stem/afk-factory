import { CircleCheckIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import {
  DiscardButton,
  FormAlert,
  SaveButton,
} from "@/client/features/work-items/components/form-feedback";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import { WorkItemFormDialog } from "@/client/features/work-items/components/work-item-form-dialog";
import {
  addedMessage,
  isBlankForm,
} from "@/client/features/work-items/lib/add-form";
import { firstErrorField } from "@/client/features/work-items/lib/form-errors";
import {
  isPreviewShortcut,
  isSaveShortcut,
} from "@/client/features/work-items/lib/keyboard";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useDescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { CHECK_SPRING, EASE_OUT, SELECTION_SLIDE } from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";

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
  const tabs = useDescriptionTabs(() => elements.description);
  // 「続けて追加」。覚えずに、開くたびにオフから始める。
  const [continuous, setContinuous] = useState(false);
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりにタイトルへ移す。
    if (mounted.current) {
      focusTitle();
      tabs.setTab("write");
      setContinuous(false);
    }
    mounted.current = true;
    // 開閉が変わったときだけ動かす。focusTitle は描画のたびに作り直されるので、依存に入れない。
  }, [open]);
  const apple = isApplePlatform(navigator.userAgent);

  // 保存に成功したら、次の項目を「書く」から始める。
  useLayoutEffect(() => {
    if (notice !== undefined) tabs.setTab("write");
  }, [notice]);

  // 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。プレビュー中は入力欄が隠れていて、エラーの赤い枠も見えない。
  // フォーカスの移動は form 側が先に試すが、隠れた入力欄は受けない(inert)。戻して inert が外れた描画の後に、ここで移す。
  useLayoutEffect(() => {
    if (errors.fields.description === undefined) return;
    tabs.returnToWrite(firstErrorField(errors) === "description");
    // 保存の失敗ごとに一度だけ動かす。
  }, [form.failures]);

  return (
    <WorkItemFormDialog
      open={open}
      onOpenChange={setOpen}
      title="作業項目を追加"
      description="質問されなくても進められるように書きます。"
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
        tabs.setTab("write");
        setContinuous(false);
        restoreFocus();
      }}
      onExitComplete={() => {
        mounted.current = false;
      }}
      onSubmit={() => {
        void form.save(continuous);
      }}
      onKeyDown={(event) => {
        const native = event.nativeEvent;
        if (!paletteOpen && isPreviewShortcut(native, apple)) {
          // このフォームの中でだけ効く。ブラウザの既定の動作は止めるが、
          // ブラウザが先に取るキー(Firefox の ⌘ + Shift + P など)は止められないことがある。
          event.preventDefault();
          tabs.showTab(tabs.tab === "write" ? "preview" : "write");
          return;
        }
        if (!isSaveShortcut(native, apple, paletteOpen)) return;
        event.preventDefault();
        void form.save(continuous);
      }}
      footer={
        <>
          <DiscardButton
            visible={!isBlankForm(values)}
            disabled={form.saving}
            onClick={() => {
              // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
              form.discard();
              setOpen(false);
            }}
          />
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
                <p role="status" className="truncate text-muted-foreground">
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
                <FormAlert message={errors.form} failures={form.failures} />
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
            <SaveButton
              label="追加"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <WorkItemFields
        ids={{
          title: titleId,
          kindLabel: kindLabelId,
          description: descriptionId,
          error: errorId,
        }}
        values={values}
        errors={errors}
        elements={elements}
        tabs={tabs}
        onTitleChange={form.setTitle}
        onKindChange={form.setKind}
        onDescriptionChange={form.setDescription}
      />
    </WorkItemFormDialog>
  );
}
