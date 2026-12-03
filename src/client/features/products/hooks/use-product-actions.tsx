import { useRouter } from "@tanstack/react-router";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { Button } from "@/client/components/ui/button";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { DeleteProductDialog } from "@/client/features/products/components/delete-product-dialog";
import { RenameProductDialog } from "@/client/features/products/components/rename-product-dialog";
import { useDeleteProduct } from "@/client/features/products/hooks/use-delete-product";
import { confirmsDeletion } from "@/client/features/products/lib/product-deletion";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// パスが、そのプロダクトのページ(どちらかのタブ)か。
function isProductPage(pathname: string, productId: string): boolean {
  return (
    isOnScreen(pathname, `/products/${productId}`) ||
    isOnScreen(pathname, `/products/${productId}/settings`)
  );
}

/**
 * プロダクト全体への操作「名前を変更」と「削除」を用意する。
 *
 * プロダクトのページの、どのタブでも同じ操作を出すために、タブの外で呼ぶ。
 * 2つのダイアログの開閉の状態を持つので、プロダクトが替わるときは、呼ぶ部品ごと作り直す(`key`)。
 * 同じプロダクトのページの、ほかのタブへ移り始めたら、開いているダイアログを閉じる。
 *
 * @param product 操作の対象のプロダクト。`workItemCount` が 1 以上なら、削除の前に確かめる。
 * @returns `toolbar` は上の帯の右端に置く「名前を変更」と「…」(削除)。
 *   `commands` は ⌘K の「このプロダクト」の項目。
 *   `dialogs` は、2つのダイアログ。`Page` の外に置く。
 */
export function useProductActions(product: ProductDetail): {
  toolbar: ReactNode;
  commands: PageCommandGroup;
  dialogs: ReactNode;
} {
  const reduceMotion = usePrefersReducedMotion();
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
  // 呼ぶ部品はタブを移っても外れないので、ダイアログも外れない。
  // 「戻る」(⌘[)やパレットでタブを移ったときに、後ろの画面だけが変わらないよう、移り始めに閉じる。
  // 閉じ終えたときは、画面を移ったので、フォーカスを戻さない(useDialogFocusLifecycle)。
  // ページを離れるときは、移った先の画面が描かれたときに、部品ごと外れて消える。
  const { id } = product;
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ pathChanged, toLocation }) => {
        if (!pathChanged || !isProductPage(toLocation.pathname, id)) return;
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
    // プロダクト全体への操作なので、見出しの列ではなく、上の帯に小さく置く。
    toolbar: (
      <div className="flex items-center gap-1">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className={cn("text-[13px]", MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            type="button"
            onClick={() => setRenameOpen(true)}
            {...tapMotion(reduceMotion)}
          >
            <PencilIcon className="size-3.5 text-muted-foreground" />
            名前を変更
          </m.button>
        </Button>
        {/*
          削除を選ぶと作業項目の一覧へ移る。フォーカスは、移った先の見出しへ移る。
          属する作業項目があれば、先に確認のダイアログを開く。
        */}
        <MoreActionsMenu
          label="その他の操作"
          actions={[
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
      </div>
    ),
    commands,
    // 2つのダイアログの開閉の状態は、このフックを呼んだ部品が持つ。プロダクトのページを離れると、部品ごと外れて閉じる。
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
