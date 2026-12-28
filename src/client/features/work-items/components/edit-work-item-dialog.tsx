import { useState } from "react";

import type {
  RepositorySetup,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { WorkItemDialog } from "@/client/features/work-items/components/work-item-dialog";
import { useEditWorkItemForm } from "@/client/features/work-items/hooks/use-edit-work-item-form";
import { useReadinessCheck } from "@/client/features/work-items/hooks/use-readiness-check";
import { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import { kindChoices } from "@/client/features/work-items/lib/kind-availability";
import {
  EDIT_KINDS,
  kindFieldMode,
} from "@/client/features/work-items/lib/pickable-kinds";
import {
  locksQuestion,
  questionLockedNote,
} from "@/client/features/work-items/lib/question-lock";
import { factoryChoicePending } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  locksPlacement,
  placementLockedNote,
  productsForPullRequest,
} from "@/client/features/work-items/lib/work-item-repository";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

// 編集で選べる種別は、いつも同じなので、描くたびに作り直さない。
const EDIT_CHOICES = kindChoices(EDIT_KINDS, EDIT_KINDS);

/**
 * タスクを編集するダイアログ。詳細の画面の「編集」から開く。
 *
 * 形と動きは、追加のダイアログと同じにする。保存に成功したら、画面の読み直しを待ってから閉じる。
 * 「不足を確かめる」も同じで、今の入力で、足りないものを確かめる。保存は、確かめに止められない。
 * `setups` は、登録したリポジトリごとの状態。録画の欄を出すかを決めるのに使う。読めていない(null)ときは、欄を出さない。
 * 成功はトーストで知らせない。閉じると、新しい値が後ろの画面に見えるため。
 */
export function EditWorkItemDialog({
  item,
  products,
  setups,
  dialog,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  setups: readonly RepositorySetup[] | null;
  dialog: ReturnType<typeof useScreenDialog>;
}) {
  const { open, setOpen, restoreFocus, discardFocusReturn } = dialog;
  const form = useEditWorkItemForm(
    item,
    open,
    () => setOpen(false),
    products,
    setups,
  );
  const { values, errors, elements } = form;
  const locked = locksPlacement(item.status, item.canceledMidRun);
  const questionLocked = locksQuestion(item.kind, item.status);
  // 説明の欄がないタスクは、2つの欄に分ける中身がないので、広げない。
  // 開いている間にタスクの状態が変わっても、枠の大きさと欄の並びが跳ばないよう、開き方ごとに値を固定する。
  const [fixedWide, setFixedWide] = useState({
    session: form.session,
    wide: !questionLocked,
  });
  if (fixedWide.session !== form.session) {
    setFixedWide({ session: form.session, wide: !questionLocked });
  }
  const { wide } = fixedWide;
  // レビューのタスクは、元の PR のリポジトリを登録したプロダクトだけを選べる。保存の検査は、フック(`products`)の全体の一覧で行う。
  const offeredProducts =
    item.kind === "review" && item.pullRequest !== null
      ? productsForPullRequest(products, item.pullRequest.repository)
      : products;
  const readiness = useReadinessCheck({
    open,
    body: form.readinessBody,
    onValid: form.clearErrors,
    onFailure: form.showCheckFailure,
  });
  const lifecycle = useWorkItemDialogLifecycle({
    open,
    form,
    restoreFocus,
    discardFocusReturn,
    // 結果は、閉じ終えてから消す。閉じる動きの途中で消すと、中身が消えるちらつきになる。
    onRestart: readiness.reset,
  });

  return (
    <WorkItemDialog
      open={open}
      onOpenChange={setOpen}
      title="タスクを編集"
      description="質問されなくても進められるように書きます。"
      lifecycle={lifecycle}
      onSave={() => {
        void form.save();
      }}
      wide={wide}
      controls={{
        save: { label: "保存", saving: form.saving, pending: form.pending },
        discard: {
          visible: form.changed,
          onDiscard: () => {
            // 入力は、閉じる動きが終わってから保存した値に戻る(onCloseAutoFocus)。
            form.discard();
            setOpen(false);
          },
        },
        // タイトルと説明を変えられないタスク(レビュー、結果の出た調査)には、足りないものを確かめる相手の文がない。レビューの種別は、確かめも断る。
        readiness: questionLocked ? undefined : readiness,
        keepAdding: undefined,
        // 保存した説明を、そのまま比べて、そのまま保存する。案内の行を取り除かないので、見出しは入れない。
        offersTemplate: false,
        notice: undefined,
        formError: errors.form,
        failures: form.failures,
      }}
      inputs={{
        values,
        errors,
        elements,
        session: form.session,
        products: offeredProducts,
        productId: values.productId,
        onProductChange: form.setProduct,
        repository: form.repository,
        onRepositoryChange: form.setRepository,
        // 保存したプロダクトのまま、使うリポジトリが決まらないタスク(選んだリポジトリを外されたタスク)では、欄を出して選び直せるようにする。
        // 進行中、一時停止、確認待ちの間と、続きのある中止の間は選び直せないので、そのためには出さない。
        needsRepositoryChoice:
          !locked &&
          item.repository === null &&
          values.productId === item.productId,
        placementLockedNote: locked
          ? placementLockedNote(item.status)
          : undefined,
        questionLockedNote: questionLocked
          ? questionLockedNote(item.kind)
          : undefined,
        kindChoices:
          kindFieldMode(values.kind) === "fixed" ? null : EDIT_CHOICES,
        onTitleChange: form.setTitle,
        onKindChange: form.setKind,
        patternLocked: form.patternLocked,
        onPatternChange: form.setPattern,
        factoryChoice: form.showsFactoryChoice
          ? {
              checked: values.factoryChooses,
              onChange: form.setFactoryChooses,
              pending: factoryChoicePending(
                values.factoryChooses,
                item.patternChosenBy,
              ),
            }
          : undefined,
        onCausedByChange: form.setCausedBy,
        causedByOwnerId: item.id,
        onDescriptionChange: form.setDescription,
        showsRecording: form.showsRecording,
        onRecordingChange: form.setRecording,
        startAfterLocked: form.startAfterLocked,
        onStartAfterChange: form.setStartAfter,
      }}
    />
  );
}
