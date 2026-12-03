import type { ProductDetail } from "@/client/features/products/api/products-api";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";

/**
 * プロダクトのページの、設定のタブ(`/products/$id/settings`)の本文。
 *
 * 見出し、タブ、上の帯の操作は、タブをまたいで残るよう、プロダクトのページの枠が持つ。
 * 本文には、節を縦に並べる。今は「リポジトリ」の節だけ。
 * `githubOwners` は、登録した GitHub の owner の名前。リポジトリの節へ渡す。
 */
export function ProductSettingsTab({
  product,
  githubOwners,
}: {
  product: ProductDetail;
  githubOwners: readonly string[];
}) {
  // 後から、検証やエージェントへの指示などの節を、この下に足す。
  return <RepositoriesSection product={product} githubOwners={githubOwners} />;
}
