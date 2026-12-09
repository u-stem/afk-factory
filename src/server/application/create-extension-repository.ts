import type { Clock } from "@/server/application/ports/clock";
import type { ExtensionRepositoryCreator } from "@/server/application/ports/extension-repository-creator";
import type { ExtensionTemplate } from "@/server/application/ports/extension-template";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { SetProductExtension } from "@/server/application/set-product-extension";
import {
  EXTENSION_REPOSITORY_CREATION_LIMIT,
  EXTENSION_REPOSITORY_WINDOW_MS,
  type ExtensionRepositoryFieldError,
  type ExtensionRepositoryRefusal,
  parseExtensionRepositoryName,
} from "@/server/domain/extension-repository";
import type { GhFailure } from "@/server/domain/gh-failure";

/**
 * 拡張リポジトリを作って結べたか。
 *
 * 失敗のうち、GitHub にリポジトリが残るのは `unconfirmed` と `not_linked` だけである。
 * - `not_found`: プロダクトがない
 * - `occupied`: もう拡張リポジトリを結んでいる
 * - `rate_limited`: 1時間に作れる数(`limit`)に達している
 * - `invalid`: 名前が決まりに合わないか、GitHub が作ることを断った(欄のエラーを持つ)
 * - `unavailable`: gh で GitHub に問い合わせられなかった(欄のエラーを持つ)
 * - `unconfirmed`: 作ったかどうか分からない(GitHub に残っているかもしれない)
 * - `not_linked`: GitHub には作ったが、プロダクトに結べなかった。`fullName` を持つ
 *
 * 成功と `not_linked` は、ひな形を push できたか(`templatePushed`)を持つ。
 */
type CreateExtensionRepositoryResult =
  | {
      readonly ok: true;
      readonly fullName: string;
      readonly templatePushed: boolean;
    }
  // 理由を1つずつ分けて置く。呼び出し側が理由を順に除いたとき、残りの型が絞られるようにするため。
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "occupied" }
  | {
      readonly ok: false;
      readonly reason: "rate_limited";
      readonly limit: number;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly ExtensionRepositoryFieldError[];
    }
  | { readonly ok: false; readonly reason: "unconfirmed" }
  | {
      readonly ok: false;
      readonly reason: "not_linked";
      readonly fullName: string;
      readonly templatePushed: boolean;
    };

export type CreateExtensionRepository = (
  productId: string,
  input: { readonly name: string },
) => Promise<CreateExtensionRepositoryResult>;

// GitHub が確かに断った理由。ここにあれば入力の誤りとして、ないものは gh で問い合わせられなかったこととして扱う。
const REFUSALS: ReadonlySet<ExtensionRepositoryRefusal | GhFailure> = new Set<
  ExtensionRepositoryRefusal | GhFailure
>(["name_taken", "owner_denied", "rejected"]);

/**
 * プロダクトに、新しい非公開のリポジトリを、ひな形つきで作って、拡張リポジトリとして結ぶユースケースを作る。
 *
 * 作業項目を介さずに GitHub へ作る、ファクトリーで唯一の経路である。
 * 作るのは、非公開のリポジトリだけで、中身は、同梱のひな形だけである(`ExtensionTemplate`)。
 * 順は、確かめる(名前、プロダクト、まだ結んでいないこと、1時間の上限)、作る、ひな形を push する、結ぶ、である。
 * 結ぶのは、`set-product-extension` と同じ道で、結んでいるものがないときだけに限る(`ifEmpty`)。
 * 持ち主と権限の確かめ、作業するリポジトリと兼ねない決まり、忘れる記憶、着手の確かめは、そちらがそのまま行う。
 *
 * 作ったリポジトリは、どの失敗でも消さない。
 * - ひな形を push できなくても、結んで成功を返す(`templatePushed` が false)。設定の画面の行が、コミットがないことを案内する
 * - 作った後に結べなければ、作ったリポジトリの名前を持つ `not_linked` を返す。利用者が、結ぶか消す
 * - 作ったかどうか分からなければ、`unconfirmed` を返す
 *
 * 上限は、ローリングの1時間に `EXTENSION_REPOSITORY_CREATION_LIMIT` 回まで。メモリにだけ持ち、サーバーを起こし直すと消える。
 * 数えるのは、作ったか、作ったかもしれない試みだけで、GitHub が確かに断った試みは数えない。
 * 枠は gh を呼ぶ前に取る。同時に届いた要求が、上限を超えて作れないようにするため。
 * 上限と名前の決まりの SSOT は、`domain/extension-repository.ts` である。
 *
 * @param deps プロダクトの保存先と、リポジトリを作る道具と、名前で引く GitHub への問い合わせと、ひな形を push する道具と、
 *   結ぶユースケースと、時計と、記録を残す関数(ひな形を push できなかったことと、結べなかったことを残す)。
 * @returns リポジトリを作る関数。
 */
export function createCreateExtensionRepository(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly creator: ExtensionRepositoryCreator;
  readonly github: Pick<GithubRepositories, "findByName">;
  readonly template: ExtensionTemplate;
  readonly link: SetProductExtension;
  readonly clock: Clock;
  readonly log: (message: string) => void;
}): CreateExtensionRepository {
  // 作ったか、作ったかもしれない試みの時刻。窓から出たものは、次の要求で捨てる。
  const attempts = new Set<{ readonly at: number }>();

  // 枠を1つ取る。上限に達していれば undefined。返す関数で、取った枠を返す。
  function takeSlot(): (() => void) | undefined {
    const now = deps.clock.now().getTime();
    for (const attempt of attempts) {
      if (now - attempt.at >= EXTENSION_REPOSITORY_WINDOW_MS) {
        attempts.delete(attempt);
      }
    }
    if (attempts.size >= EXTENSION_REPOSITORY_CREATION_LIMIT) {
      return undefined;
    }
    const attempt = { at: now };
    attempts.add(attempt);
    return () => {
      attempts.delete(attempt);
    };
  }

  return async (productId, input) => {
    const product = deps.products.findById(productId);
    if (product === undefined) return { ok: false, reason: "not_found" };
    if (product.extension !== null) return { ok: false, reason: "occupied" };
    const name = parseExtensionRepositoryName(input.name);
    if (!name.ok) {
      return {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", ...name.error }],
      };
    }
    const releaseSlot = takeSlot();
    if (releaseSlot === undefined) {
      return {
        ok: false,
        reason: "rate_limited",
        limit: EXTENSION_REPOSITORY_CREATION_LIMIT,
      };
    }
    const created = await deps.creator.createPrivate(name.argument);
    if (!created.ok) {
      if (created.outcome === "unknown") {
        return { ok: false, reason: "unconfirmed" };
      }
      // 確かに作られていないので、枠を返す。
      releaseSlot();
      return {
        ok: false,
        reason: REFUSALS.has(created.code) ? "invalid" : "unavailable",
        errors: [{ field: "name", code: created.code }],
      };
    }
    // 結べなくても、ひな形は、作ったリポジトリに入れておく。
    const pushed = await deps.template.push(created.fullName);
    if (!pushed.ok) {
      deps.log(
        `Failed to push the template to ${created.fullName}: ${pushed.detail}`,
      );
    }
    const templatePushed = pushed.ok;
    const answer = await deps.github.findByName(created.fullName);
    const repository = answer.ok ? answer.value.repository : null;
    if (repository === null) {
      deps.log(
        `Created ${created.fullName} but could not link it: ${
          answer.ok ? "not_found" : answer.failure
        }`,
      );
      return {
        ok: false,
        reason: "not_linked",
        fullName: created.fullName,
        templatePushed,
      };
    }
    const linked = await deps.link(productId, {
      githubId: repository.githubId,
      ifEmpty: true,
    });
    if (!linked.ok) {
      deps.log(
        `Created ${repository.fullName} but could not link it: ${linked.reason}`,
      );
      return {
        ok: false,
        reason: "not_linked",
        fullName: repository.fullName,
        templatePushed,
      };
    }
    return { ok: true, fullName: repository.fullName, templatePushed };
  };
}
