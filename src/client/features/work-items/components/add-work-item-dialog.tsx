import { useLayoutEffect, useState } from "react";

import type { RepositorySetup } from "@/client/features/work-items/api/work-items-api";
import { WorkItemDialog } from "@/client/features/work-items/components/work-item-dialog";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useAddWorkItemForm } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFileIntake } from "@/client/features/work-items/hooks/use-file-intake";
import { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import {
  addControls,
  addInputs,
} from "@/client/features/work-items/lib/work-item-dialog-controls";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";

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
    false,
  );
  const { notice, elements, focusTitle } = form;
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
      controls={addControls(
        form,
        { checked: continuous, onChange: setContinuous },
        () => {
          // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
          form.discard();
          setOpen(false);
        },
      )}
      inputs={addInputs(form, products)}
    />
  );
}
