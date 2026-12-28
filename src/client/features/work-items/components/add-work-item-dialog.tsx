import { useLayoutEffect, useState } from "react";

import type { RepositorySetup } from "@/client/features/work-items/api/work-items-api";
import { WorkItemDialog } from "@/client/features/work-items/components/work-item-dialog";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import {
  type AddOrigin,
  useAddWorkItemForm,
} from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFileIntake } from "@/client/features/work-items/hooks/use-file-intake";
import { useReadinessCheck } from "@/client/features/work-items/hooks/use-readiness-check";
import { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import {
  findingSeedDescription,
  seededDescription,
} from "@/client/features/work-items/lib/add-form";
import { factoryChoicePending } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import {
  type AddSeed,
  useSeededAddDialog,
} from "@/client/hooks/use-seeded-add-dialog";
import type { Destination } from "@/client/lib/audit-item-destination";
import { finishDescription } from "@/shared/description-template";

type DialogProps = {
  products: readonly ProductOption[];
  pageProductId: string | undefined;
  setups: readonly RepositorySetup[] | null;
};

/**
 * タスクを追加するダイアログ。一覧の上の帯のボタンか、コマンドパレットから開く。
 *
 * 保存したら閉じる。「続けて追加」がオンのときは、開いたまま入力を空に戻し、続けて次のタスクを書けるようにする。
 * 「不足を確かめる」は、押したときだけ、足す前に、足りないものを確かめる。結果は説明の下に出す。保存を待たせず、止めない。
 * 閉じるときと、「続けて追加」で次のタスクへ移るときは、動いている確かめをやめ、結果を消す。
 * 「続けて追加」は、開くたびにオフから始める。
 * 画像は、選ぶ、貼り付ける、落とす、のどれでも付けられる。閉じても、ページを開いている間は残る。
 * 幅ごとの形は、`WorkItemDialog` が決める。
 * `products` は生きているプロダクトの一覧で、プロダクトの選択肢と初期値に使う。
 * `pageProductId` は、開いている画面がプロダクトのページなら、そのプロダクトの ID。プロダクトの初期値に使う。
 * `setups` は、登録したリポジトリごとの状態。選んだリポジトリに合う種別だけを選べるようにすることと、録画の欄を出すかを決めることに使う。
 * 一覧そのものが読めていない(null)ときは、種別を絞らず、録画の欄も出さない。
 * ダイアログは案内で、種別の可否はサーバーが着手のときに決める。
 */
export function AddWorkItemDialog(props: DialogProps) {
  return (
    <AddDialog
      {...props}
      dialog={useAddWorkItemDialog()}
      origin={{ kind: "draft" }}
    />
  );
}

/**
 * 用意した入力から開く、タスクを追加するダイアログ。改善案の行の「タスクを足す」と、監査の指摘の「不具合のタスクを足す」が開く。
 *
 * 通常のダイアログと同じ入力欄と保存の動きで、次が違う。
 * - 開くたびに、用意した入力(`AddSeed`)から始める
 * - 改善案からは、種別を、選べるなら「改善」にする。使える設定の行き先(`destination`)があれば、そのプロダクトとリポジトリを選んで始め、なければ選ばない
 * - 監査の指摘からは、種別を、選べるなら「不具合」にし、原因のタスクと、監査のタスクのプロダクトとリポジトリを選んで始める
 * - どの選びも、人が選び直せる
 * - 入力と画像はメモリにだけ持つ。通常のダイアログの下書き(localStorage)は、読みも、書きも、消しもしない。閉じたら、入力を捨てる
 * - 「破棄」と「続けて追加」は置かない。閉じれば入力は捨てられ、追加したら閉じる
 * - 改善案から開いたときは、保存すると、足したタスクを、案に結ぶ
 * - 閉じ終えたとき、開く前の押した要素がもうなければ、開いた画面が決めた先(`AddSeed.returnFocus`)へフォーカスを移す
 */
export function SeededAddWorkItemDialog({
  destination,
  ...props
}: DialogProps & {
  /** 使える設定の行き先(`liveDestination`)。なければ undefined。 */
  destination: Destination | undefined;
}) {
  const dialog = useSeededAddDialog();
  return (
    <AddDialog
      {...props}
      dialog={dialog}
      origin={{ kind: "seed", seed: dialog.seed, destination }}
    />
  );
}

// 用意した入力の出どころを伝える、見出しの下の文。
function seedNote(seed: AddSeed): string {
  return seed.from === "proposal"
    ? seededDescription(seed.auditProposal)
    : findingSeedDescription(seed.auditNumber);
}

// 通常のダイアログと、用意した入力から開くダイアログが、共有する本体。違いは、開閉の状態(`dialog`)と、入力の出どころ(`origin`)だけである。
function AddDialog({
  products,
  pageProductId,
  setups,
  dialog,
  origin,
}: DialogProps & {
  dialog: ReturnType<typeof useAddWorkItemDialog>;
  origin: AddOrigin;
}) {
  const { open, setOpen, discardFocusReturn, focusRequests } = dialog;
  const seeded = origin.kind === "seed";
  // 用意した入力から開いたときは、押した要素がもうなければ(案の行が、区画を移ったときなど)、開いた画面が決めた先へ移す。
  const restoreFocus = () =>
    seeded
      ? dialog.restoreFocusOr(origin.seed?.returnFocus)
      : dialog.restoreFocus();
  const form = useAddWorkItemForm(
    open,
    () => setOpen(false),
    products,
    pageProductId,
    setups,
    origin,
  );
  const { values, errors, notice, elements, focusTitle } = form;
  const dragging = useFileIntake(open, form.attached.attach);
  // 開いたまま「タスクを追加」を選ばれたときは、パレットが閉じた後に、タイトルへ移す。
  useFocusOnOpenRequest(focusRequests, () => elements.title, focusTitle);
  // 「続けて追加」。覚えずに、開くたびにオフから始める。用意した入力から開いたときは、置かず、いつもオフである。
  const [continuous, setContinuous] = useState(false);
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
    onRestart: () => {
      setContinuous(false);
      readiness.reset();
    },
  });
  // 保存に成功したら、次のタスクを「書く」から始める。前のタスクの確かめの結果は、次のタスクのものではないので、消す。
  useLayoutEffect(() => {
    if (notice === undefined) return;
    lifecycle.tabs.setTab("write");
    readiness.reset();
  }, [notice]);

  return (
    <WorkItemDialog
      open={open}
      onOpenChange={setOpen}
      title="タスクを追加"
      description={
        origin.kind === "seed" && origin.seed !== undefined
          ? seedNote(origin.seed)
          : "質問されなくても進められるように書きます。"
      }
      showsDescriptionOnPhone={seeded}
      lifecycle={lifecycle}
      onSave={() => {
        void form.save(continuous);
      }}
      emptied={form.emptied}
      wide
      images={{ attached: form.attached, dragging }}
      controls={{
        save: { label: "追加", saving: form.saving, pending: form.pending },
        discard: {
          visible: !seeded && !form.blank,
          onDiscard: () => {
            // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
            form.discard();
            setOpen(false);
          },
        },
        readiness,
        keepAdding: seeded
          ? undefined
          : { checked: continuous, onChange: setContinuous },
        offersTemplate: true,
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
        onCausedByChange: form.setCausedBy,
        onDescriptionChange: form.setDescription,
        showsRecording: form.showsRecording,
        onRecordingChange: form.setRecording,
        onStartAfterChange: form.setStartAfter,
        // プレビューには、保存される説明を出す。テンプレートのままなら、空の表示になる。
        previewOf: finishDescription,
      }}
    />
  );
}
