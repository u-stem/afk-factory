import type {
  ApiFieldError,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  hasInvalidValue,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";

/**
 * 選んだプロダクトのリポジトリを返す。
 *
 * @param productId 選んでいるプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @returns リポジトリの `owner/name`。プロダクトが未定か、一覧にないときは空。
 */
export function repositoriesOf(
  productId: string | null | undefined,
  products: readonly ProductOption[],
): readonly string[] {
  if (typeof productId !== "string") return [];
  return (
    products.find((product) => product.id === productId)?.repositories ?? []
  );
}

/**
 * Issue のリポジトリを、選んだプロダクトが登録していれば、そのプロダクトの表記で返す。
 *
 * Issue から足したタスクのプロダクトを選んだときに、リポジトリを選び直さずに済むようにする。
 * リポジトリが1つのプロダクトは、欄を出さずに、それに決まる(`showsRepositoryField`)ので、選ばない。
 * 比べるときは、大文字と小文字を区別しない(GitHub と同じ)。
 *
 * @param productId 選んだプロダクト。
 * @param issueRepository 元の Issue のリポジトリの `owner/name`。
 * @param products 生きているプロダクトの一覧。
 * @returns プロダクトが登録した表記のリポジトリ。リポジトリが2つ未満か、登録していなければ null。
 */
export function issueRepositoryIn(
  productId: string | null,
  issueRepository: string,
  products: readonly ProductOption[],
): string | null {
  const repositories = repositoriesOf(productId, products);
  if (repositories.length < 2) return null;
  return (
    repositories.find(
      (name) => name.toLowerCase() === issueRepository.toLowerCase(),
    ) ?? null
  );
}

/**
 * レビューのタスクが選べるプロダクトと、そのリポジトリを返す。
 *
 * レビューのタスクは、元の PR があるリポジトリだけで着手できる。サーバーは、ほかのリポジトリへの付け替えを断る。
 * そのため、選択欄には、そのリポジトリを登録したプロダクトだけを並べ、リポジトリも、それ1つに絞る。
 * 比べるときは、大文字と小文字を区別しない(GitHub と同じ)。サーバーは、GitHub の ID で見分けるが、画面は ID を持たない。
 *
 * @param products 生きているプロダクトの一覧。
 * @param pullRequestRepository 元の PR のリポジトリの `owner/name`。
 * @returns リポジトリを登録したプロダクトを、プロダクトが登録した表記のリポジトリ1つに絞って、一覧の順に返す。
 */
export function productsForPullRequest(
  products: readonly ProductOption[],
  pullRequestRepository: string,
): readonly ProductOption[] {
  return products.flatMap((product) => {
    const repository = product.repositories.find(
      (name) => name.toLowerCase() === pullRequestRepository.toLowerCase(),
    );
    return repository === undefined
      ? []
      : [{ ...product, repositories: [repository] }];
  });
}

/**
 * リポジトリの欄を出すかを決める。
 *
 * リポジトリが1つのプロダクトでは、それに決まるので出さない。
 * ただし、選んだリポジトリが外されて決まらないタスクでは、1つでも出す。選び直せるようにするため。
 *
 * @param productId 選んでいるプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @param needsChoice 保存したタスクが、そのプロダクトで使うリポジトリの決まらないタスクか。追加では false。
 */
export function showsRepositoryField(
  productId: string | null | undefined,
  products: readonly ProductOption[],
  needsChoice = false,
): boolean {
  const count = repositoriesOf(productId, products).length;
  return count >= 2 || (needsChoice && count === 1);
}

/**
 * 保存するリポジトリを決める。
 *
 * @param choice 欄で選んだリポジトリ。選んでいなければ undefined、「未定」なら null。
 * @param productId 保存するプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @returns 選んだものがそのプロダクトにあれば、その表記。なければ null。
 */
export function resolveRepositoryChoice(
  choice: string | null | undefined,
  productId: string | null,
  products: readonly ProductOption[],
): string | null {
  if (typeof choice !== "string") return null;
  return repositoriesOf(productId, products).includes(choice) ? choice : null;
}

/**
 * タスクが実際に使うリポジトリを決める。
 *
 * 選んだリポジトリがあればそれ、なければ、プロダクトのリポジトリがちょうど1つのとき、それを使う。
 * サーバーの決め方(`effectiveRepository`)と同じで、保存の前に使う。
 * 追加のダイアログは、種別の絞りと、録画の欄を出すかの判断に使う。編集のダイアログは、録画の欄の判断に、`usedRepositoryAfterEdit` を通して使う。
 *
 * @param productId 選んでいるプロダクト。
 * @param choice 保存に送るリポジトリ(`resolveRepositoryChoice`)。選んでいなければ null。
 * @param products 生きているプロダクトの一覧。
 * @returns 使うリポジトリの `owner/name`。決まらなければ null。
 */
export function usedRepository(
  productId: string | null,
  choice: string | null,
  products: readonly ProductOption[],
): string | null {
  if (choice !== null) return choice;
  const [only, ...rest] = repositoriesOf(productId, products);
  return only !== undefined && rest.length === 0 ? only : null;
}

/**
 * 編集で、保存した後のタスクが実際に使うリポジトリを決める。
 *
 * 選んだリポジトリを外されたタスクは、プロダクトのリポジトリが1つでも、選び直すまで決まらない(サーバーの `effectiveRepository`)。
 * 保存した値が未定で、プロダクトを変えていなければ、欄で選んだものだけを使う。ほかは、追加と同じ決め方(`usedRepository`)である。
 *
 * @param productId 選んでいるプロダクト。
 * @param choice 欄で選んだリポジトリ(`resolveRepositoryChoice`)。選んでいなければ null。
 * @param saved 保存した、プロダクトと、タスクが使うリポジトリ。
 * @param products 生きているプロダクトの一覧。
 * @returns 使うリポジトリの `owner/name`。決まらなければ null。
 */
export function usedRepositoryAfterEdit(
  productId: string | null,
  choice: string | null,
  saved: {
    readonly productId: string | null;
    readonly repository: string | null;
  },
  products: readonly ProductOption[],
): string | null {
  return productId === saved.productId && saved.repository === null
    ? choice
    : usedRepository(productId, choice, products);
}

/**
 * 保存がリポジトリの欄のエラーで失敗した後の入力を返す。送ったリポジトリが外されていたので、「未定」を選んだ入力にする。
 *
 * そのまま保存し直すと、同じエラーになるため。
 * 外されたことを表すのは `invalid_value` だけ。`locked`(進行中などで変えられない)では、選んだリポジトリを残す。
 *
 * @param values 今の入力。
 * @param errors 保存の API が返したエラー。
 * @returns リポジトリの欄に `invalid_value` があれば、リポジトリを null(未定)にした入力。なければ `values` そのもの。
 */
export function undecideRemovedRepository<
  T extends { readonly repository: string | null | undefined },
>(values: T, errors: readonly ApiFieldError[]): T {
  return hasInvalidValue(errors, "repository")
    ? { ...values, repository: null }
    : values;
}

/**
 * タスクのプロダクトとリポジトリを、今の状態では変えられないかを答える。
 *
 * 進行中、一時停止、入力待ち、確認待ちの間は変えられない。続きは、着手したときのリポジトリで進むため。
 * 進行中か一時停止から中止したタスクも変えられない。「元に戻す」で一時停止に戻り、続きを同じリポジトリで進めるため。
 * 分け方は、サーバーの `locksPlacement`(src/server/domain/work-item.ts)と揃える。
 * 調査の結果が出た後(確認待ちと完了)も、サーバーは変えさせない(`locksQuestion`)。画面は、その状態のタスクに編集を出さないので、ここでは見ない。
 *
 * @param status タスクの状態。
 * @param canceledMidRun 進行中か一時停止から中止したか。詳細の API が返す値。
 */
export function locksPlacement(
  status: WorkItemStatus,
  canceledMidRun: boolean,
): boolean {
  // 状態が増えたら、どちらかに決めるまで型検査を通さない。
  // `default` を書かず、どの case も値を返す形にする。漏れた状態は値を返さない道になり、戻り値の型(boolean)に合わないため。
  switch (status) {
    case "running":
    case "paused":
    case "awaiting_input":
    case "in_review":
      return true;
    case "canceled":
      return canceledMidRun;
    case "todo":
    case "on_hold":
    case "failed":
    case "reported":
    case "merge_checking":
    case "awaiting_children":
    case "done":
      return false;
  }
}

/**
 * プロダクトとリポジトリを変えられないときに、欄の下に添える文を返す。
 *
 * @param status タスクの状態。変えられない(`locksPlacement`)と分かっているタスクの状態を渡す。
 * @returns 中止のタスクなら、元に戻すと続きから進むことを伝える文。ほかは、変えられない状態を挙げる文。
 */
export function placementLockedNote(status: WorkItemStatus): string {
  return status === "canceled"
    ? "中止を元に戻すと続きから進むので、プロダクトとリポジトリを変えられません。"
    : "進行中、一時停止、入力待ち、確認待ちの間はプロダクトとリポジトリを変えられません。";
}
