import { PencilIcon, Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import { useMemo } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { Button } from "@/client/components/ui/button";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { RenameProductDialog } from "@/client/features/products/components/rename-product-dialog";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";
import { useDeleteProduct } from "@/client/features/products/hooks/use-delete-product";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。
 *
 * 見出しはプロダクトの名前。
 * 上の階層の画面がないので、「戻る」は置かない(スマホの幅では、帯の左に「サイドバーを開く」が出る)。
 * 上の帯に「名前を変更」と「…」(削除)を置く。⌘K からも、同じ操作を選べる。
 * 本文には、節を縦に並べる。今は「リポジトリ」の節だけ。
 * `githubOwners` は、登録した GitHub の owner の名前。リポジトリの節へ渡す。
 */
export function ProductSettingsPage({
  product,
  githubOwners,
}: {
  product: ProductDetail;
  githubOwners: readonly string[];
}) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、入力中の値やダイアログの状態が、別のプロダクトの画面へ持ち越される。
  return (
    <ProductSettingsView
      key={product.id}
      product={product}
      githubOwners={githubOwners}
    />
  );
}

function ProductSettingsView({
  product,
  githubOwners,
}: {
  product: ProductDetail;
  githubOwners: readonly string[];
}) {
  const reduceMotion = usePrefersReducedMotion();
  const rename = useScreenDialog();
  const { setOpen: setRenameOpen } = rename;
  const deleteProduct = useDeleteProduct(product);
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
          onSelect: deleteProduct,
        },
      ],
    }),
    [setRenameOpen, deleteProduct],
  );

  return (
    <>
      <Page
        title={product.name}
        commands={commands}
        toolbar={
          // プロダクト全体への操作なので、見出しの列ではなく、上の帯に小さく置く。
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
            {/* 削除を選ぶと作業項目の一覧へ移る。フォーカスは、移った先の見出しへ移る。 */}
            <MoreActionsMenu
              label="その他の操作"
              actions={[
                {
                  id: "delete",
                  label: "削除",
                  icon: Trash2Icon,
                  destructive: true,
                  onSelect: deleteProduct,
                },
              ]}
            />
          </div>
        }
      >
        {/* 後から、検証やエージェントへの指示などの節を、この下に足す。 */}
        <RepositoriesSection product={product} githubOwners={githubOwners} />
      </Page>
      {/* 開閉の状態はこの画面が持つ。画面を移ると、部品ごと外れて閉じる。 */}
      <RenameProductDialog product={product} dialog={rename} />
    </>
  );
}
