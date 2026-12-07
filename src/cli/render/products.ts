import type { Product } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { formatTable } from "@/cli/table";

/**
 * プロダクトの一覧を、名前、リポジトリ、ID の表にする。
 *
 * ID は、`--product` に渡せる。名前でも渡せるので、ID は薄く添える。
 *
 * @param products 生きているプロダクト。作った順。
 * @param env 端末の状態。
 * @returns 出力する行。
 */
export function renderProducts(
  products: readonly Safe<Product>[],
  env: RenderEnv,
): string[] {
  if (products.length === 0) {
    return [
      "プロダクトはまだありません。",
      env.style.dim("プロダクトとリポジトリの登録は、画面の設定でします。"),
    ];
  }
  return formatTable(
    products.map((product) => ({
      cells: [
        { text: product.name, paint: env.style.bold },
        { text: product.repositories.join(", ") },
        { text: product.id, paint: env.style.dim },
      ],
    })),
    { align: ["left", "left", "left"], flex: 1, indent: "", width: env.width },
  );
}
