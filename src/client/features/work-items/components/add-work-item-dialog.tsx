import { CircleCheckIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import {
  DiscardButton,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/features/work-items/components/form-feedback";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import { WorkItemFormDialog } from "@/client/features/work-items/components/work-item-form-dialog";
import {
  addedMessage,
  isBlankForm,
} from "@/client/features/work-items/lib/add-form";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFormDialogLifecycle } from "@/client/features/work-items/hooks/use-form-dialog-lifecycle";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { CHECK_SPRING, EASE_OUT } from "@/client/lib/motion";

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
  // 「続けて追加」。覚えずに、開くたびにオフから始める。
  const [continuous, setContinuous] = useState(false);
  const { tabs, dialogProps } = useFormDialogLifecycle({
    open,
    form,
    restoreFocus,
    onRestart: () => setContinuous(false),
  });
  const handleKeyDown = useFormShortcuts(tabs, () => {
    void form.save(continuous);
  });

  // 保存に成功したら、次の項目を「書く」から始める。
  useLayoutEffect(() => {
    if (notice !== undefined) tabs.setTab("write");
  }, [notice]);

  return (
    <WorkItemFormDialog
      open={open}
      onOpenChange={setOpen}
      title="作業項目を追加"
      description="質問されなくても進められるように書きます。"
      {...dialogProps}
      onSubmit={() => {
        void form.save(continuous);
      }}
      onKeyDown={handleKeyDown}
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
          <FooterMessageRow visible={hasMessage}>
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
          </FooterMessageRow>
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
