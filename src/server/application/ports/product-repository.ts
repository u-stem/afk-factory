import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { LabeledProduct } from "@/server/domain/issue-label";
import type {
  Product,
  ProductExtension,
  ProductSummary,
  ProductValues,
} from "@/server/domain/product";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";
import type { NewRepository } from "@/server/domain/repository";
import type {
  RepositoryIdentity,
  RepositoryOwner,
  StoredRepository,
} from "@/server/domain/repository-identity";
import type { SettingChangeEntry } from "@/server/domain/setting-change";

/** 保存したリポジトリの1行と、最後に GitHub で確かめた結果。まだ確かめていなければ `lastCheck` は null。 */
export type RepositoryRow = StoredRepository & {
  readonly lastCheck: RepositoryCheck | null;
};

/** 一覧に並べるプロダクト。`repositories` は、リポジトリの正式な表記を、`findById` と同じ順に並べたもの。 */
export type ProductListItem = ProductSummary & {
  readonly repositories: readonly string[];
};

/**
 * リポジトリを外した結果。
 *
 * `not_found` はプロダクトかリポジトリがないこと。`in_use` は、使うタスクがあって断ったこと。
 * `confirm_required` は、着手待ち、失敗、マージ後の CI 待ちのタスクが使うので、確かめを求めたこと。`workItemCount` はその数。
 */
export type RepositoryRemoval =
  | { readonly kind: "removed" }
  | { readonly kind: "not_found" }
  | { readonly kind: "in_use" }
  | { readonly kind: "confirm_required"; readonly workItemCount: number };

/**
 * プロダクトと、その下のリポジトリの保存先。
 *
 * 生きている(削除の印のない)プロダクトの中で、名前は一意である。
 * 名前のぶつかりと、同じプロダクトへの二重の登録は、保存先の一意の制約が見つけ、結果の値で返す。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 *
 * ファクトリーの範囲や振る舞いを変える書き込みは、書くのと同じトランザクションで、設定の履歴に足す。値が変わらなかった書き込みは、足さない。
 * 人の操作の入口は、保存先を作るときに、組み立てが決める。プロダクトとリポジトリの管理の入口は、画面の API だけである。
 * ファクトリー自身の書き込み(`purgeDeletedBefore` と `renameExtension`)は、入口を、呼ぶ側が引数で渡す。
 * 確かめの結果(`recordRepositoryCheck`)は、足さない。GitHub の ID と名前を書き戻し、重なった行を消すだけで、範囲は変わらないため。
 * ただし、重なった行と一緒に消えた点検の流し方は、ファクトリー自身の書き込みとして足す。
 *
 * リポジトリの行を消す書き込みは、同じトランザクションで、その行の点検の流し方も消す。登録し直しても戻らない。
 */
export interface ProductRepository {
  /** プロダクトを追加する。生きているプロダクトと名前がぶつかれば、書かずに `name_taken` を返す。 */
  add(product: ProductValues): "added" | "name_taken";

  /** 生きているプロダクトを、作った順に返す。同じ時刻なら ID の順にする。 */
  list(): ProductListItem[];

  /** 生きているプロダクトを、リポジトリと、属する生きているタスクの数と一緒に返す。なければ undefined を返す。 */
  findById(id: string): Product | undefined;

  /** 生きているプロダクトの名前と更新日時を書き換える。ほかの生きているプロダクトと名前がぶつかれば、書かずに `name_taken` を返す。 */
  rename(
    id: string,
    name: string,
    updatedAt: Date,
  ): "renamed" | "not_found" | "name_taken";

  /** 生きているプロダクトに、削除の印を付け、点検を切にする。付けたら true、ないか印が付いていれば false を返す。元に戻しても、点検は切のままである。 */
  markDeleted(id: string, deletedAt: Date): boolean;

  /**
   * 削除の印を外す。印のないプロダクトも `restored` にする。
   *
   * 生きている別のプロダクトと名前がぶつかれば、外さずに `name_taken` を返す。
   */
  restore(id: string): "restored" | "not_found" | "name_taken";

  /**
   * 削除の時刻(UTC のミリ秒)が `thresholdMs` 以前のプロダクトを、1つのトランザクションで完全に消す。属するタスク(消したものも含む)を未定にし、リポジトリと一緒に消す。消したプロダクトの数を返す。
   *
   * @param entry 消した入口。設定の履歴に書く。
   */
  purgeDeletedBefore(thresholdMs: number, entry: SettingChangeEntry): number;

  /**
   * 生きているプロダクトに、リポジトリを足す。
   *
   * プロダクトが生きているかの確かめと書き込みは、1つのトランザクションで行う。
   * 同じプロダクトに同じ `fullName` か同じ `githubId` があれば、書かずに `already_registered` を返す。
   * どれかのプロダクトの拡張リポジトリと同じリポジトリなら、書かずに `registered_as_extension` を返す。
   * 拡張リポジトリは、消したプロダクトのものも数える。見分け方は domain の `isSameRepository` と同じ。
   * 足すときは、同じトランザクションで、前のリポジトリの名前をタスクに書く。書くタスクは domain の `judgeRepositoryAddition` が決める。
   * 同じプロダクトから前に外したリポジトリなら、点検が見つけた問題も引き継ぐ。
   */
  addRepository(
    repository: NewRepository,
  ):
    | "added"
    | "product_not_found"
    | "already_registered"
    | "registered_as_extension";

  /**
   * 生きているプロダクトの拡張リポジトリを、結び直す。前のものは置き換える。
   *
   * プロダクトが生きているかの確かめと、作業するリポジトリとのぶつかりの確かめと、書き込みは、1つのトランザクションで行う。
   * どれかのプロダクトの作業するリポジトリの行と同じリポジトリなら、書かずに `registered_as_work_repository` を返す。
   * 作業するリポジトリの行は、消したプロダクトのものも数える。見分け方は domain の `isSameRepository` と同じ。
   * 同じリポジトリを、複数のプロダクトの拡張リポジトリにしてよい。
   *
   * `ifEmpty` が真なら、結んでいるものがないときだけ書く。別のリポジトリを結んでいれば、置き換えずに `occupied` を返す。
   * 同じリポジトリを結んでいるときは、そのまま `set` にする。「元に戻す」が、新しく結んだものを消さないために使う。
   */
  setExtension(
    productId: string,
    extension: ProductExtension,
    options?: { readonly ifEmpty?: boolean },
  ): "set" | "product_not_found" | "registered_as_work_repository" | "occupied";

  /**
   * 生きているプロダクトの拡張リポジトリを、外す。
   *
   * 今結んでいるものが `expectedGithubId` のときだけ外す。確かめと書き込みは、1つのトランザクションで行う。
   * 別のリポジトリを結んでいるか、何も結んでいなければ、外さずに `changed` を返す。古い画面が、別の画面で結んだものを消さないため。
   */
  clearExtension(
    productId: string,
    expectedGithubId: string,
  ): "cleared" | "product_not_found" | "changed";

  /**
   * 拡張リポジトリの名前を、GitHub が答えた今の名前に書き換える。
   *
   * その `githubId` を結んでいる、消したプロダクトも含むすべてのプロダクトの行を、1つの文で書き換える。ID と、結んだプロダクトは変えない。
   * 着手の前の確かめが、改名に気づいたときに呼ぶ。
   *
   * @param entry 書き換えた入口。設定の履歴に書く。
   */
  renameExtension(
    githubId: string,
    fullName: string,
    entry: SettingChangeEntry,
  ): void;

  /** 消したプロダクトのものも含めて、すべてのプロダクトの拡張リポジトリを返す。作業するリポジトリの候補から除くために使う。 */
  listExtensionRepositories(): readonly RepositoryOwner[];

  /** 生きているプロダクトの拡張リポジトリを、作った順に返す。結んでいないプロダクトは含めない。同じリポジトリを結んだプロダクトの数だけ、重ねて返す。拡張リポジトリの中身を確かめるために使う。 */
  listLiveExtensions(): readonly ProductExtension[];

  /** 消したプロダクトのものも含めて、すべてのプロダクトの作業するリポジトリを返す。拡張リポジトリの候補から除くために使う。 */
  listWorkRepositories(): readonly RepositoryOwner[];

  /**
   * 生きているプロダクトから、そのプロダクトのリポジトリの行を消す。
   *
   * 使うタスクを数えて、消すかを domain の `judgeRepositoryRemoval` で決める。数えるのと消すのは、1つのトランザクションで行う。
   * 確かめのダイアログを開いている間に状況が変わっても、この判断が勝つ。
   * 点検の流し方と結果も消す。点検が見つけた問題は、登録し直したときなどに引き継ぐために残す。
   *
   * @param confirmed 利用者が、着手待ち、失敗、マージ後の CI 待ちのタスクが使うことを確かめたか。
   */
  removeRepository(
    productId: string,
    repositoryId: string,
    confirmed: boolean,
  ): RepositoryRemoval;

  /** 生きているプロダクトの、正式な表記が `fullName` のリポジトリの行を返す。大文字と小文字は区別する。なければ undefined を返す。 */
  findRepository(
    productId: string,
    fullName: string,
  ): RepositoryRow | undefined;

  /** 生きているプロダクトの、すべてのリポジトリの行が、登録された時刻を、行の ID を鍵にして返す。 */
  listRepositoryRegistrations(): ReadonlyMap<string, Date>;

  /**
   * 生きているプロダクトの、すべてのリポジトリの、最後に GitHub で確かめた結果を、行の ID を鍵にして返す。まだ確かめていない行は含めない。
   * 画面が、行ごとに引かず、1回で読むために使う。
   */
  listRepositoryChecks(productId: string): ReadonlyMap<string, RepositoryCheck>;

  /**
   * GitHub で確かめた結果を、1つのトランザクションで書く。
   *
   * 結果と時刻は、確かめた行と、同じ `githubId` を持つすべての行に書く。
   * 使ってはいけない結果は、`githubId` を持たない行にも、名前が大文字と小文字を区別せずに同じなら書く。
   * ただし、使ってよいという結果は、今の名前に書き戻せた行にだけ書き、古い名前のまま残った行の結果は消す。
   * `identity` があれば(使ってよいと分かったとき)、同じトランザクションで、ID と今の名前を書き戻す。
   * 手順は domain の `planRepositoryIdentity` が決める。ID を埋め、同じ ID の行の名前を書き換え、重なった行を消し、
   * そのプロダクトのタスク(消したものも含む)のうち、古い名前を選んだものを新しい名前にする。
   * 同じリポジトリの行を前に外していれば、点検が見つけたその問題を、同じプロダクトの行に結び直す。
   * タスクの更新日時は変えない。過去の実行と後片付けの予定は、動いたときの名前のまま残す。
   */
  recordRepositoryCheck(
    repositoryId: string,
    record: {
      readonly check: RepositoryCheck;
      readonly identity: RepositoryIdentity | null;
    },
  ): void;

  /**
   * 生きているプロダクトの、Issue のラベルの接頭辞を書き換える。null は、ファクトリー全体の接頭辞に合わせることを表す。
   * 名前の変更ではないので、更新日時は変えない。
   */
  setIssueLabelPrefix(
    productId: string,
    prefix: string | null,
  ): "set" | "not_found";

  /**
   * プロダクトの、1回の実行の上限の上書きを返す。プロダクトの行がなければ undefined を返す。
   *
   * 消したプロダクトの行も読む。呼ぶ側は、タスクの効いているプロダクト(`effectiveProductId`)の ID を渡す。
   */
  findRunLimits(productId: string): ProductRunLimits | undefined;

  /**
   * 生きているプロダクトの、1回の実行の上限の上書きを、送られた項目だけ書き換える。null は、全体の設定に従うことを表す。
   * 値が変わった項目ごとに、設定の履歴に1行足す。名前の変更ではないので、更新日時は変えない。
   */
  setRunLimits(
    productId: string,
    changes: Partial<ProductRunLimits>,
  ): "set" | "not_found";

  /**
   * 生きているプロダクトを、接頭辞とリポジトリと一緒に、作った順に返す。同じ時刻なら ID の順にする。
   * 同じラベルを分け合うプロダクトを見つけるために使う。
   */
  listLabeledProducts(): readonly LabeledProduct[];

  /**
   * 生きているプロダクトを、`listLabeledProducts` と同じ形で返す。ただし、接頭辞が決まりを外れているプロダクトは、`products` に入れずに、`unreadable` に並べる。
   * Issue からタスクを足す回が、壊れた1つの行で、ほかのプロダクトの Issue を止めないために使う。
   * `name` は、プロダクトの名前で、読めなかったことを画面と端末に出すために使う。
   * `reason` は、読めなかった理由の文で、プロダクトの ID を含む。ログにだけ書く。
   */
  listIntakeProducts(): {
    readonly products: readonly LabeledProduct[];
    readonly unreadable: readonly {
      readonly id: string;
      readonly name: string;
      readonly reason: string;
    }[];
  };

  /** 生きているプロダクトの、すべてのリポジトリの行を返す。名前の順(大文字と小文字を区別しない順、同じなら ID の順)に並べる。 */
  listRegisteredRepositories(): readonly StoredRepository[];
}
