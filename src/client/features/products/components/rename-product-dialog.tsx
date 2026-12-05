import { useRouter } from "@tanstack/react-router";

import {
  type ProductDetail,
  renameProduct,
} from "@/client/features/products/api/products-api";
import { ProductNameDialog } from "@/client/features/products/components/product-name-dialog";
import { useProductNameForm } from "@/client/features/products/hooks/use-product-name-form";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/**
 * プロダクトの名前を変えるダイアログ。プロダクトの設定の画面の「…」の「名前を変更」と ⌘K から開く。
 *
 * 保存に成功したら、読み直しを待ってから閉じる。閉じた時点で、見出しとサイドバーに新しい名前が出ているようにするため。
 * 成功はトーストで知らせない。閉じると、新しい名前が見えるため。
 */
export function RenameProductDialog({
  product,
  dialog,
}: {
  product: ProductDetail;
  dialog: ReturnType<typeof useScreenDialog>;
}) {
  const router = useRouter();
  const { open, setOpen, restoreFocus, discardFocusReturn, focusRequests } =
    dialog;
  const form = useProductNameForm({
    open,
    initialName: product.name,
    close: () => setOpen(false),
    restoreFocus,
    discardFocusReturn,
    submit: async (name, { closeAfterSuccess }) => {
      const result = await renameProduct(product.id, { name });
      if (!result.ok) return result;
      // 読み直しに失敗しても、名前は変わっている。閉じる。
      await router.invalidate().catch(() => undefined);
      closeAfterSuccess();
      return undefined;
    },
  });
  // 開いたまま ⌘K の「名前を変更」を選ばれたときは、パレットが閉じた後に、名前の欄へ移す。
  useFocusOnOpenRequest(focusRequests, form.focusName);

  return (
    <ProductNameDialog
      open={open}
      onOpenChange={setOpen}
      title="名前を変更"
      description="サイドバーと見出しに出る名前です。"
      saveLabel="保存"
      form={form}
    />
  );
}
