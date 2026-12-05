import { useRouter } from "@tanstack/react-router";

import { addProduct } from "@/client/features/products/api/products-api";
import { ProductNameDialog } from "@/client/features/products/components/product-name-dialog";
import { useAddProductDialog } from "@/client/features/products/hooks/use-add-product-dialog";
import {
  forgetCreatedProduct,
  markCreatedProduct,
} from "@/client/features/products/hooks/use-created-product";
import { useProductNameForm } from "@/client/features/products/hooks/use-product-name-form";
import { unlinkNextScreen } from "@/client/hooks/use-back-target";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import { isOnScreen } from "@/client/lib/arrival-focus";

/**
 * プロダクトを追加するダイアログ。どの画面からでも開く。
 *
 * 保存に成功したら、一覧を読み直してから閉じ、そのプロダクトの設定の画面へ移る。
 * トーストは出さない。移った先の画面とサイドバーで伝わるため。
 * 移った先の画面では、リポジトリの入力欄がフォーカスを受ける(use-created-product.ts)。
 */
export function AddProductDialog() {
  const router = useRouter();
  const { open, setOpen, restoreFocus, discardFocusReturn, focusRequests } =
    useAddProductDialog();
  const form = useProductNameForm({
    open,
    initialName: "",
    close: () => setOpen(false),
    restoreFocus,
    discardFocusReturn,
    submit: async (name, { isOpen, closeAfterSuccess }) => {
      const result = await addProduct({ name });
      if (!result.ok) return result;
      // サイドバーに項目が入ってから移る。移った先で、サイドバーの項目が選ばれた状態で出るようにするため。
      // 読み直しに失敗しても、プロダクトはできている。
      await router.invalidate().catch(() => undefined);
      // 保存の途中に閉じられていたら、移らない。閉じた後に、不意に別の画面へ連れて行かないため。
      // 作ったことは、サイドバーに入る項目で伝わる。
      const stillOpen = isOpen();
      // 移るより先に閉じ始める。閉じる動きが終わるまで、保存中の表示を変えないため(useSaveState)。
      // 閉じ終えたときには別の画面にいるので、フォーカスは戻さず、移った先へは枠が移す(useFormDialogLifecycle)。
      closeAfterSuccess();
      if (!stillOpen) return undefined;
      // 移った先の設定の画面で、リポジトリの入力欄がフォーカスを受けるよう、印を付けてから移る。
      markCreatedProduct(result.id);
      // 設定の画面の「戻る」は、作る前の画面ではなく、作ったプロダクトのページにする。作る前の画面へ戻ると、どのプロダクトの設定かが食い違うため。
      unlinkNextScreen(`/products/${result.id}/settings`);
      await router
        .navigate({ to: "/products/$id/settings", params: { id: result.id } })
        .catch(() => undefined);
      // 移れなかったとき(失敗したか、待つ間に別の画面へ移されたとき)は、印を残さない。
      // 後で別の道からその画面を開いたときに、入力欄へ移さないため。
      // 移れたときは、画面が最初の描画で印を読み、エフェクトで忘れる(useArrivedFromCreation)。
      if (
        !isOnScreen(
          router.state.location.pathname,
          `/products/${result.id}/settings`,
        )
      ) {
        forgetCreatedProduct(result.id);
      }
      return undefined;
    },
  });
  // 開いたまま「プロダクトを追加」を選ばれたときは、パレットが閉じた後に、名前の欄へ移す。
  useFocusOnOpenRequest(focusRequests, form.focusName);

  return (
    <ProductNameDialog
      open={open}
      onOpenChange={setOpen}
      title="プロダクトを追加"
      description="作ったあと、設定のページで GitHub のリポジトリを登録します。"
      saveLabel="追加"
      form={form}
    />
  );
}
