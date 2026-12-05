import { useRouter } from "@tanstack/react-router";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import type { PageCommandGroup } from "@/client/components/page-commands";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { DeleteProductDialog } from "@/client/features/products/components/delete-product-dialog";
import { RenameProductDialog } from "@/client/features/products/components/rename-product-dialog";
import { useDeleteProduct } from "@/client/features/products/hooks/use-delete-product";
import { confirmsDeletion } from "@/client/features/products/lib/product-deletion";
import { movesBetweenProductViews } from "@/client/features/products/lib/product-page-path";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/**
 * プロダクト全体への操作「名前を変更」と「削除」を用意する。プロダクトのページと、その設定の画面で呼ぶ。
 *
 * 2つのダイアログの開閉の状態を持つので、プロダクトが替わるときは、呼ぶ部品ごと作り直す(`key`)。
 * プロダクトのページの、未完了と完了の表示の間を移り始めたら、開いているダイアログを閉じる(`movesBetweenProductViews`)。
 * 設定の画面との間など、別の画面へ移るときは閉じず、画面と一緒に、閉じる動きなしで消える。
 *
 * @param product 操作の対象のプロダクト。`workItemCount` が 1 以上なら、削除の前に確かめる。
 * @returns `menu` は、設定の画面の上の帯の右端に置く「…」(名前を変更、削除)。
 *   `commands` は ⌘K の「このプロダクト」の項目。どちらの画面にも置く。
 *   `dialogs` は、2つのダイアログ。`Page` の外に置く。
 */
export function useProductActions(product: ProductDetail): {
  menu: ReactNode;
  commands: PageCommandGroup;
  dialogs: ReactNode;
} {
  const router = useRouter();
  const rename = useScreenDialog();
  const { setOpen: setRenameOpen } = rename;
  const deleteProduct = useDeleteProduct(product);
  const confirmDelete = useScreenDialog();
  const { setOpen: setConfirmOpen } = confirmDelete;
  // 属する作業項目があれば、消すとそれらが未定になるので、確かめてから消す。
  const confirms = confirmsDeletion(product.workItemCount);
  // コマンドパレットは、返した Promise が解決するまで、閉じた後のフォーカスを決めずに待つ。
  const requestDelete = useCallback((): Promise<void> => {
    if (!confirms) return deleteProduct();
    setConfirmOpen(true);
    return Promise.resolve();
  }, [confirms, deleteProduct, setConfirmOpen]);
  // プロダクトのページの部品は、未完了と完了の表示を移っても外れないので、ダイアログも外れない。
  // 「戻る」(⌘[)やパレットで表示を移ったときに、後ろの画面だけが変わらないよう、移り始めに閉じる。
  // 閉じ終えたときは、画面を移ったので、フォーカスを戻さない(useDialogFocusLifecycle)。
  // 別の画面(プロダクトのページと設定の画面の間を含む)へ移るときは、ここでは閉じない。
  // 移った先の画面が描かれたときに、部品ごと外れて、閉じる動きなしで消える(docs/ui/principles.md の「編集」)。
  const { id } = product;
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
        if (
          !movesBetweenProductViews(
            fromLocation?.pathname,
            toLocation.pathname,
            id,
          )
        ) {
          return;
        }
        setRenameOpen(false);
        setConfirmOpen(false);
      }),
    [router, id, setRenameOpen, setConfirmOpen],
  );
  const commands = useMemo<PageCommandGroup>(
    () => ({
      heading: "このプロダクト",
      commands: [
        {
          id: "rename",
          label: "名前を変更",
          icon: PencilIcon,
          keywords: ["rename", "名前", "変更"],
          opensDialog: true,
          onSelect: () => setRenameOpen(true),
        },
        {
          id: "delete",
          label: "このプロダクトを削除",
          icon: Trash2Icon,
          keywords: ["削除", "delete"],
          opensDialog: confirms,
          onSelect: requestDelete,
        },
      ],
    }),
    [setRenameOpen, requestDelete, confirms],
  );

  return {
    // プロダクト全体への操作なので、見出しの列ではなく、設定の画面の上の帯に小さく置く。
    // どちらもまれな操作なので、ボタンにせず、「…」にまとめる。
    // 削除を選ぶと作業項目の一覧へ移る。フォーカスは、移った先の見出しへ移る。
    // 属する作業項目があれば、先に確認のダイアログを開く。
    menu: (
      <MoreActionsMenu
        label="その他の操作"
        actions={[
          {
            id: "rename",
            label: "名前を変更",
            icon: PencilIcon,
            opensDialog: true,
            onSelect: () => setRenameOpen(true),
          },
          {
            id: "delete",
            label: "削除",
            icon: Trash2Icon,
            destructive: true,
            opensDialog: confirms,
            onSelect: requestDelete,
          },
        ]}
      />
    ),
    commands,
    // 2つのダイアログの開閉の状態は、このフックを呼んだ部品が持つ。その画面を離れると、部品ごと外れて閉じる。
    dialogs: (
      <>
        <RenameProductDialog product={product} dialog={rename} />
        <DeleteProductDialog
          product={product}
          dialog={confirmDelete}
          onConfirm={deleteProduct}
        />
      </>
    ),
  };
}
