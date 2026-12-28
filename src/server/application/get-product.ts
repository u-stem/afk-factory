import {
  type ExtensionBlocker,
  extensionBlocker,
} from "@/server/application/extension-blocker";
import type { ListRepositorySetups } from "@/server/application/list-repository-setups";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductExtensionChecks } from "@/server/application/product-extension-checks";
import {
  type RepositoryBlocker,
  repositoryBlocker,
} from "@/server/application/repository-blocker";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  effectiveIssueLabelPrefix,
  issueLabelName,
  type SharedLabelProduct,
  sharedLabelProducts,
} from "@/server/domain/issue-label";
import type { Product, ProductExtension } from "@/server/domain/product";
import {
  FOLLOW_FACTORY_RUN_LIMITS,
  type ProductRunLimits,
  type RunLimits,
} from "@/server/domain/product-run-limits";

/**
 * 1件のプロダクト。登録したリポジトリごとに、設定のファイルがないと分かっているか(`configMissing`)と、終わっていない初期設定のタスクがあるか(`setupInProgress`)と、使えない理由(`blocker`)を持つ。
 * 拡張リポジトリは、そのプロダクトのタスクのすべてを着手できなくしている理由(`blocker`)を持つ。
 */
export type ProductDetail = Omit<Product, "repositories" | "extension"> & {
  /** Issue のラベルの設定と、同じラベルでリポジトリを分け合うほかのプロダクト。画面は、この値をそのまま出す。 */
  readonly issueLabel: {
    /** プロダクト自身の接頭辞。決めていなければ null。 */
    readonly prefix: string | null;
    /** このプロダクトが使うラベルの名前。 */
    readonly name: string;
    /** ファクトリー全体の接頭辞。プロダクトが決めていないとき、使われる。 */
    readonly factoryPrefix: string;
    /** 同じラベルで、同じリポジトリを登録しているほかのプロダクト。 */
    readonly shared: readonly SharedLabelProduct[];
  };
  /** 1回の実行の上限。画面は、上書きと、全体に従うときに効く値を並べて出す。 */
  readonly runLimits: {
    /** プロダクトの上書き。null のタスクは、全体の設定に従う。 */
    readonly product: ProductRunLimits;
    /** ファクトリー全体の設定の今の値。 */
    readonly factory: RunLimits;
  };
  readonly extension:
    | (ProductExtension & {
        /** 拡張リポジトリを使ってはいけないか、取り込めないか、中身が正しくない理由。なければ null。まだ確かめていないときも null。 */
        readonly blocker: ExtensionBlocker | null;
      })
    | null;
  readonly repositories: readonly (Product["repositories"][number] & {
    /**
     * 設定のファイルがないと分かっているか。まだ読んでいないときと、読んだ結果がほかのときは偽。
     * 使ってはいけない理由が出ているときは偽にする。同じ原因を、1つの行に2度出さないため。
     */
    readonly configMissing: boolean;
    /** 同じリポジトリを使う、終わっていない初期設定のタスクがあるか。追加のダイアログと同じ決まりで決める(`createListRepositorySetups`)。 */
    readonly setupInProgress: boolean;
    /** リポジトリを使うタスクのすべてを着手できなくしている理由。なければ null。 */
    readonly blocker: RepositoryBlocker | null;
  })[];
};

export type GetProduct = (id: string) => ProductDetail | undefined;

/**
 * プロダクトを1件返すユースケースを作る。
 *
 * 各リポジトリに、設定のファイルがないと分かっているかと、終わっていない初期設定のタスクがあるかと、使えない理由を添える。
 * 初期設定のタスクがあるかは、追加のダイアログが読むものと同じ決まりで決める。ここに写さず、`setups` から引く。
 * 使えない理由は、新しく GitHub に問い合わせず、保存した最後の確かめの結果と、設定のファイルの確かめの記憶から決める(`repositoryBlocker`)。
 * 拡張リポジトリの理由は、拡張リポジトリの確かめの記憶から決める(`extensionBlocker`)。
 * Issue のラベルは、プロダクトの接頭辞とファクトリー全体の接頭辞から決め、同じラベルを分け合うプロダクトを添える(`sharedLabelProducts`)。
 * 1回の実行の上限は、プロダクトの上書きと、全体の設定の今の値を並べる。
 *
 * @param deps プロダクトの保存先と、ファクトリー全体の設定と、設定のファイルの確かめの記憶と、拡張リポジトリの確かめの記憶と、登録したリポジトリごとの初期設定の状態。
 * @returns 生きているプロダクトを、リポジトリと一緒に返す関数。なければ undefined を返す。
 */
export function createGetProduct(deps: {
  readonly repository: Pick<
    ProductRepository,
    | "findById"
    | "listRepositoryChecks"
    | "listLabeledProducts"
    | "findRunLimits"
  >;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly extensionChecks: Pick<ProductExtensionChecks, "last">;
  readonly setups: ListRepositorySetups;
}): GetProduct {
  return (id) => {
    const product = deps.repository.findById(id);
    if (product === undefined) return undefined;
    const checks = deps.repository.listRepositoryChecks(id);
    const { extension } = product;
    const settings = deps.settings.get();
    const factoryPrefix = settings.issueLabelPrefix;
    // 接頭辞は、プロダクトの一般の読み出しに含めない。ラベルを見るこの読み出しだけが読む。
    const labeled = deps.repository.listLabeledProducts();
    const setups = deps.setups().filter((setup) => setup.productId === id);
    const issueLabelPrefix =
      labeled.find((item) => item.id === id)?.issueLabelPrefix ?? null;
    return {
      ...product,
      issueLabel: {
        prefix: issueLabelPrefix,
        name: issueLabelName(
          effectiveIssueLabelPrefix(issueLabelPrefix, factoryPrefix),
        ),
        factoryPrefix,
        shared: sharedLabelProducts(id, labeled, factoryPrefix),
      },
      runLimits: {
        product: deps.repository.findRunLimits(id) ?? FOLLOW_FACTORY_RUN_LIMITS,
        factory: {
          timeLimitMinutes: settings.timeLimitMinutes,
          budgetUsd: settings.budgetUsd,
        },
      },
      extension:
        extension === null
          ? null
          : {
              ...extension,
              blocker: extensionBlocker(
                deps.extensionChecks.last(extension.githubId),
              ),
            },
      repositories: product.repositories.map((repository) => {
        const config = deps.configs.last(repository.fullName)?.read;
        const blocker = repositoryBlocker({
          check: checks.get(repository.id) ?? null,
          config,
        });
        return {
          ...repository,
          configMissing:
            config?.kind === "missing" && blocker?.kind !== "access",
          setupInProgress:
            setups.find((setup) => setup.repository === repository.fullName)
              ?.setupInProgress ?? false,
          blocker,
        };
      }),
    };
  };
}
