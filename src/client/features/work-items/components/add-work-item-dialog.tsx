import { useLayoutEffect, useState } from "react";

import type { RepositorySetup } from "@/client/features/work-items/api/work-items-api";
import { WorkItemDialog } from "@/client/features/work-items/components/work-item-dialog";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFileIntake } from "@/client/features/work-items/hooks/use-file-intake";
import { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import { factoryChoicePending } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import {
  finishDescription,
  usesTemplate,
  withTemplate,
} from "@/shared/description-template";

/**
 * タスクを追加するダイアログ。一覧の上の帯のボタンか、コマンドパレットから開く。
 *
 * 保存したら閉じる。「続けて追加」がオンのときは、開いたまま入力を空に戻し、続けて次のタスクを書けるようにする。
 * 「続けて追加」は、開くたびにオフから始める。
 * 画像は、選ぶ、貼り付ける、落とす、のどれでも付けられる。閉じても、ページを開いている間は残る。
 * 形は、`WorkItemDialog` が決める。
 * `products` は生きているプロダクトの一覧で、プロダクトの選択肢と初期値に使う。
 * `pageProductId` は、開いている画面がプロダクトのページなら、そのプロダクトの ID。プロダクトの初期値に使う。
 * `setups` は、登録したリポジトリごとの状態。選んだリポジトリに合う種別だけを選べるようにすることと、録画の欄を出すかを決めることに使う。
 * 一覧そのものが読めていない(null)ときは、種別を絞らず、録画の欄も出さない。
 * ダイアログは案内で、種別の可否はサーバーが着手のときに決める。
 */
export function AddWorkItemDialog({
  products,
  pageProductId,
  setups,
}: {
  products: readonly ProductOption[];
  pageProductId: string | undefined;
  setups: readonly RepositorySetup[] | null;
}) {
  const { open, setOpen, restoreFocus, discardFocusReturn, focusRequests } =
    useAddWorkItemDialog();
  const form = useAddWorkItemForm(
    open,
    () => setOpen(false),
    products,
    pageProductId,
    setups,
  );
  const { values, errors, notice, elements, focusTitle } = form;
  const dragging = useFileIntake(open, form.attached.attach);
  // 開いたまま「タスクを追加」を選ばれたときは、パレットが閉じた後に、タイトルへ移す。
  useFocusOnOpenRequest(focusRequests, () => elements.title, focusTitle);
  // 「続けて追加」。覚えずに、開くたびにオフから始める。
  const [continuous, setContinuous] = useState(false);
  const lifecycle = useWorkItemDialogLifecycle({
    open,
    form,
    restoreFocus,
    discardFocusReturn,
    onRestart: () => setContinuous(false),
  });
  // 保存に成功したら、次のタスクを「書く」から始める。
  useLayoutEffect(() => {
    if (notice !== undefined) lifecycle.tabs.setTab("write");
  }, [notice]);

  return (
    <WorkItemDialog
      open={open}
      onOpenChange={setOpen}
      title="タスクを追加"
      description="質問されなくても進められるように書きます。"
      lifecycle={lifecycle}
      onSave={() => {
        void form.save(continuous);
      }}
      emptied={form.emptied}
      images={{ attached: form.attached, dragging }}
      controls={{
        save: { label: "追加", saving: form.saving, pending: form.pending },
        discard: {
          visible: !form.blank,
          onDiscard: () => {
            // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
            form.discard();
            setOpen(false);
          },
        },
        keepAdding: { checked: continuous, onChange: setContinuous },
        insertHeadings: usesTemplate(values.description)
          ? undefined
          : () =>
              form.setDescription(
                withTemplate(values.kind, values.description),
              ),
        notice,
        formError: errors.form,
        failures: form.failures,
      }}
      inputs={{
        values,
        errors,
        elements,
        session: form.session,
        products,
        productId: form.productId,
        onProductChange: form.setProduct,
        repository: form.repository,
        onRepositoryChange: form.setRepository,
        kindChoices: form.kindChoices,
        kindNote: form.kindNote,
        onTitleChange: form.setTitle,
        onKindChange: form.setKind,
        onPatternChange: form.setPattern,
        factoryChoice: form.showsFactoryChoice
          ? {
              checked: values.factoryChooses,
              onChange: form.setFactoryChooses,
              pending: factoryChoicePending(values.factoryChooses, null),
            }
          : undefined,
        dockerChoice:
          values.kind === "setup"
            ? { checked: values.docker, onChange: form.setDocker }
            : undefined,
        onCausedByChange: form.setCausedBy,
        onDescriptionChange: form.setDescription,
        showsRecording: form.showsRecording,
        onRecordingChange: form.setRecording,
        onStartAfterChange: form.setStartAfter,
        // プレビューには、保存される説明を出す。見出しを入れただけなら、空の表示になる。
        previewOf: finishDescription,
      }}
    />
  );
}
