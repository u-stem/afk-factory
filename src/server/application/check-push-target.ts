import type {
  CheckRepository,
  RepositoryCheckOutcome,
} from "@/server/application/check-repository";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunStop } from "@/server/application/run-control";
import { checkPushNameRepository } from "@/server/application/run-repository-target";
import type { AccessFailureReason } from "@/server/domain/preparation-access";
import { isSameRepository } from "@/server/domain/repository-identity";
import type { Preparation } from "@/server/domain/repository-preparation";

/**
 * 確かめたリポジトリ。
 *
 * `fullName` は GitHub が今答える正式な名前、`githubId` はその GitHub の ID。
 * `productIds` は、そのリポジトリを登録している、生きたプロダクトの ID を一覧の順に並べたもの。登録がなければ、プロダクトなしの `null` 1件。
 */
export type PushTarget = {
  readonly fullName: string;
  readonly githubId: string;
  readonly productIds: readonly (string | null)[];
};

/**
 * リポジトリの準備が、リポジトリを使えるかの答え。
 *
 * `refused` の `detail` は、gh で確かめられなかったときだけ、gh の失敗の種類を持つ。
 */
export type PushTargetOutcome =
  | { readonly kind: "confirmed"; readonly target: PushTarget }
  | {
      readonly kind: "refused";
      readonly reason: AccessFailureReason;
      readonly detail: string | null;
    };

/** リポジトリの準備の試みが使うリポジトリを、GitHub で確かめ直す関数。 */
export type CheckPushTarget = (
  preparation: Preparation,
  stop: RunStop,
) => Promise<PushTargetOutcome>;

type Allowed = Extract<RepositoryCheckOutcome, { kind: "allowed" }>;
type Refused = Extract<PushTargetOutcome, { kind: "refused" }>;

/**
 * 2つの確かめが、同じ向き先を答えたかを返す。
 *
 * 正式な名前、GitHub の ID、登録しているプロダクトの並びのどれも同じなら true。
 * 確かめてから使うまでに待つ流れが、使う直前の確かめ直しの答えと比べる。
 *
 * @param before 先の確かめの答え。
 * @param after 後の確かめの答え。
 */
export function isSamePushTarget(
  before: PushTarget,
  after: PushTarget,
): boolean {
  return (
    before.fullName === after.fullName &&
    before.githubId === after.githubId &&
    before.productIds.length === after.productIds.length &&
    before.productIds.every((id, index) => id === after.productIds[index])
  );
}

function refused(
  reason: AccessFailureReason,
  detail: string | null = null,
): Refused {
  return { kind: "refused", reason, detail };
}

/**
 * リポジトリの準備の試みが使うリポジトリを、覚えた結果を使わずに GitHub で確かめるユースケースを作る。
 *
 * 案作りの前と、確かめの前(複製の取り込みとコマンドを流す前)と、push の前に、同じものを使う。
 * 作業項目の着手と再開の前と同じ確かめ(`checkRepository`、覚えた結果は使わない)を、試みのリポジトリを登録している、生きたプロダクトのすべてで、一覧の順に行う。
 * 登録しているプロダクトがなければ、プロダクトなしで確かめる。最初に通らなかったところで止め、使ってはいけなければ `access_` に理由を続けた種類にする。確かめられなければ `access_unchecked` にする。
 * 続けて、同じリポジトリを指しているかを確かめる。
 * 確かめた GitHub の ID は、すべての答えで同じで、試みが ID を持てば(`preparation.githubId`)それとも同じでなければならない。ID を持たない答えは通さない。
 * 通らなければ `access_renamed` にする。登録の行が ID を持たないか、別の行が同じ名前で別の ID を持つと、名前で引いた答えが別のリポジトリになりうるため。
 * 確かめた今の名前が試みの名前と違えば(改名の後)、試みの名前も GitHub で引き(`checkPushNameRepository`)、同じ ID を指すか確かめる。
 * 別のリポジトリを指すか、何も指さなければ `access_renamed`、引けなければ `access_unchecked` にする。
 * 試みの名前で複製を取り込み、push する前に、その名前が確かめたリポジトリを指すと分かっていなければならないため。
 * 通れば、確かめた正式な名前と ID を返す。呼ぶ側は、CI の確かめ、push、PR の作成を、この名前と ID で行う。確かめたリポジトリと push の向き先が、同じ値になる。
 * 各問い合わせの後に止める合図を確かめる。止まっていれば `RunStopped` を投げる。
 *
 * @param deps 登録したリポジトリの一覧、リポジトリの確かめ、名前の問い合わせ。
 * @returns 試みと止める合図を受け取り、答えを返す関数。
 */
export function createCheckPushTarget(deps: {
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly checkRepository: CheckRepository;
  readonly github: Pick<GithubRepositories, "findByName">;
}): CheckPushTarget {
  // 1つの登録の行(か、プロダクトなし)を確かめる。通らなければ、確かめの答えの代わりに、断る答えを返す。
  async function probe(
    productId: string | null,
    fullName: string,
    stop: RunStop,
  ): Promise<Allowed | Refused> {
    const answer = await deps.checkRepository(productId, fullName, {
      reuse: false,
    });
    stop.check();
    if (answer.kind === "denied") {
      // 作る理由の名前: access_not_found、access_owner_outside、access_no_push、access_archived
      return refused(`access_${answer.reason}`);
    }
    return answer.kind === "failed"
      ? refused("access_unchecked", answer.failure)
      : answer;
  }

  return async (preparation, stop) => {
    const registered = deps.products
      .listRegisteredRepositories()
      .filter((row) => isSameRepository(preparation, row));
    const head = registered[0] ?? {
      productId: null,
      fullName: preparation.fullName,
    };
    const targets = [head, ...registered.slice(1)];
    const first = await probe(head.productId, head.fullName, stop);
    if (first.kind === "refused") return first;
    // ID を持たない答えは通さない。試みが ID を持てば、答えの ID も同じでなければならない。
    const { githubId } = first;
    if (
      githubId === null ||
      (preparation.githubId !== null && githubId !== preparation.githubId)
    ) {
      return refused("access_renamed");
    }
    for (const row of registered.slice(1)) {
      const answer = await probe(row.productId, row.fullName, stop);
      if (answer.kind === "refused") return answer;
      if (answer.githubId !== githubId || answer.fullName !== first.fullName) {
        return refused("access_renamed");
      }
    }
    if (first.fullName !== preparation.fullName) {
      const named = await checkPushNameRepository(
        deps.github,
        preparation.fullName,
        githubId,
      );
      stop.check();
      if (named.kind === "failed") {
        return refused("access_unchecked", named.failure);
      }
      if (named.kind === "different") return refused("access_renamed");
    }
    return {
      kind: "confirmed",
      target: {
        fullName: first.fullName,
        githubId,
        productIds: targets.map(({ productId }) => productId),
      },
    };
  };
}
