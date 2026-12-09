import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductExtensionChecks } from "@/server/application/product-extension-checks";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ExtensionFieldError } from "@/server/domain/repository";
import { judgeRepositoryAccess } from "@/server/domain/repository-access";

/** 結べなかった理由。`invalid` と `unavailable` は、欄のエラーを持つ。`occupied` は、結ぶのを空のときに限り、別のリポジトリを結んでいたこと。 */
type SetProductExtensionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly ExtensionFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "occupied" };

export type SetProductExtension = (
  productId: string,
  input: { readonly githubId: string; readonly ifEmpty?: boolean | undefined },
) => Promise<SetProductExtensionResult>;

function invalid(code: ExtensionFieldError["code"]): SetProductExtensionResult {
  return {
    ok: false,
    reason: "invalid",
    errors: [{ field: "extension", code }],
  };
}

/**
 * ID を持たない作業するリポジトリの名前を、GitHub で名前から引き、選んだ ID を指すものがあれば断る。
 *
 * 保存先の確かめは、ID を持たない行を名前でしか見分けられない。
 * 改名の後なら、選んだリポジトリの今の名前と、古い名前の行は、名前では同じに見えない。
 * 通してしまうと、後の確かめが行に ID を書いたときに、1つのリポジトリが両方を兼ねる。
 * ID を持たない行がなければ、GitHub に問い合わせない。同じ名前(大文字と小文字を区別しない)は、1回だけ引く。
 *
 * @returns 断る結果か、gh で問い合わせられなかった結果。断らないなら undefined。
 */
async function refuseLegacyWorkRepository(
  deps: {
    readonly repository: Pick<ProductRepository, "listWorkRepositories">;
    readonly github: Pick<GithubRepositories, "findByName">;
  },
  githubId: string,
): Promise<SetProductExtensionResult | undefined> {
  const names = new Map<string, string>();
  for (const row of deps.repository.listWorkRepositories()) {
    const key = row.fullName.toLowerCase();
    if (row.githubId === null && !names.has(key)) names.set(key, row.fullName);
  }
  for (const fullName of names.values()) {
    const answer = await deps.github.findByName(fullName);
    if (!answer.ok) {
      return {
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: answer.failure }],
      };
    }
    if (answer.value.repository?.githubId === githubId) {
      return invalid("registered_as_work_repository");
    }
  }
  return undefined;
}

/**
 * プロダクトに、候補の一覧から選んだ GitHub のリポジトリを、拡張リポジトリとして結ぶユースケースを作る。
 *
 * 画面の一覧は信じず、毎回 ID で GitHub に問い合わせ直す。覚えた結果も使わない。
 * 使ってよいかは、作業するリポジトリと同じ決まりで見る(`judgeRepositoryAccess`)。
 * 使ってよければ、GitHub が返した今の名前と ID で結ぶ。前の拡張リポジトリは置き換える。
 * `ifEmpty` を渡すと、結んでいるものがないときだけ結ぶ。別のリポジトリを結んでいれば、置き換えずに断る。「元に戻す」が使う。
 * 消したプロダクトや、ない ID のために gh を起動しないよう、プロダクトを先に軽く確かめる。
 * 作業するリポジトリと兼ねないことは、書き込みと同じトランザクションで、保存先が確かめる。
 * その前に、ID を持たない作業するリポジトリが、選んだリポジトリの古い名前でないかを、名前で引いて確かめる。
 * 拡張リポジトリの中身は、ここでは読まない。
 * 結べたら、その拡張リポジトリの確かめの記憶を忘れ、書く直前に読んだ前の拡張リポジトリの印を外し、着手を確かめさせる(`onMayStart`)。
 * 次の着手の確かめが、取り込み直して中身を読む。
 *
 * @param deps 保存先と、GitHub の問い合わせと、拡張リポジトリの確かめの記憶と、着手できない印の置き場と、着手を確かめさせる関数。
 * @returns 結んだら成功を返す関数。使ってはいけないか、作業するリポジトリなら `invalid`、
 *   gh で問い合わせられなければ `unavailable`、プロダクトがなければ `not_found`、
 *   `ifEmpty` で、別のリポジトリを結んでいれば `occupied` を返す。
 */
export function createSetProductExtension(deps: {
  readonly repository: Pick<
    ProductRepository,
    "findById" | "setExtension" | "listWorkRepositories"
  >;
  readonly github: Pick<GithubRepositories, "findById" | "findByName">;
  readonly extensionChecks: Pick<ProductExtensionChecks, "forget">;
  readonly blocks: Pick<StartBlocks, "clearExtension">;
  readonly onMayStart: () => void;
}): SetProductExtension {
  return async (productId, input) => {
    const product = deps.repository.findById(productId);
    if (product === undefined) return { ok: false, reason: "not_found" };
    const answer = await deps.github.findById(input.githubId);
    if (!answer.ok) {
      return {
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: answer.failure }],
      };
    }
    const { repository, viewerLogin } = answer.value;
    if (repository === null) return invalid("not_found");
    const denial = judgeRepositoryAccess(repository, viewerLogin);
    if (denial !== null) return invalid(denial);
    // ID を持たない作業するリポジトリは、保存先が名前でしか見分けられない。
    // 改名の後の今の名前と、古い名前の行は、名前では同じに見えないので、名前で引いて ID を知る。
    const refusal = await refuseLegacyWorkRepository(deps, repository.githubId);
    if (refusal !== undefined) return refusal;
    // ここから書き込みまでは同期で走る。上で await している間に、結び直されているかもしれないので、前に結んでいたものは、書く直前に読み直す。
    const previous = deps.repository.findById(productId)?.extension ?? null;
    const written = deps.repository.setExtension(
      productId,
      { fullName: repository.fullName, githubId: repository.githubId },
      { ifEmpty: input.ifEmpty === true },
    );
    if (written === "set") {
      // 前の拡張リポジトリで付けた印は、もう当たらない。新しい拡張リポジトリは、次の確かめで読み直す。
      if (previous !== null) deps.blocks.clearExtension(previous.fullName);
      deps.extensionChecks.forget(repository.githubId);
      deps.onMayStart();
      return { ok: true };
    }
    if (written === "product_not_found") {
      return { ok: false, reason: "not_found" };
    }
    if (written === "occupied") return { ok: false, reason: "occupied" };
    return invalid(written);
  };
}
