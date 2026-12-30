import type { FactoryHold } from "@/server/application/factory-hold";
import type { Clock } from "@/server/application/ports/clock";
import type {
  CreateRepositoryAnswer,
  ExtensionRepositoryCreator,
} from "@/server/application/ports/extension-repository-creator";
import type {
  ExtensionTemplate,
  TemplatePreparation,
  TemplatePushAnswer,
} from "@/server/application/ports/extension-template";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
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
import type { GitIdentity } from "@/server/domain/git-identity";

/**
 * 拡張リポジトリを作って結べたか。
 *
 * 失敗のうち、GitHub にリポジトリが残るのは `unconfirmed` と `not_linked` だけである。
 * - `not_found`: プロダクトがない
 * - `occupied`: もう拡張リポジトリを結んでいるか、同じプロダクトの作る操作が動いている
 * - `rate_limited`: 1時間に作れる数(`limit`)に達している
 * - `invalid`: 名前が決まりに合わないか、GitHub が作ることを断った(欄のエラーを持つ)
 * - `unavailable`: gh で GitHub に問い合わせられなかった(欄のエラーを持つ)
 * - `unconfirmed`: 作ったかどうか分からない(GitHub に残っているかもしれない)
 * - `not_linked`: GitHub には作ったが、プロダクトに結べなかった。`fullName` を持つ。作った後の手順で例外が出たときも、これにする
 * - `template_unreadable`: 同梱のテンプレートを読めない。何も作っていない
 * - `git_identity_unusable`: 利用者の git の名前かメールアドレスが、ないか、使えない形である。何も作っていない
 * - `factory_held`: 新しい作業の開始を止めている(更新の準備)。GitHub に書く操作なので、何も作っていない
 *
 * 成功と `not_linked` は、テンプレートを push できたか(`templatePushed`)を持つ。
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
  // 同梱のテンプレートを読めない。何も作っていない。
  | { readonly ok: false; readonly reason: "template_unreadable" }
  // 利用者の git の名前かメールアドレスを読めない。テンプレートのコミットの作者にできず、何も作っていない。
  | { readonly ok: false; readonly reason: "git_identity_unusable" }
  // 新しい作業の開始を止めている。何も作っていない。
  | { readonly ok: false; readonly reason: "factory_held" }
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
 * プロダクトに、新しい非公開のリポジトリを、テンプレートつきで作って、拡張リポジトリとして結ぶユースケースを作る。
 *
 * タスクを介さずに GitHub へ作る、ファクトリーで唯一の経路である。
 * 作るのは、非公開のリポジトリだけで、中身は、同梱のテンプレートだけである(`ExtensionTemplate`)。
 * 順は、確かめる(プロダクト、まだ結んでいないこと、名前、利用者の git の名前とメールアドレス、テンプレートを読めること、1時間の上限)、作る、テンプレートを push する、結ぶ、である。
 * 利用者の git の名前とメールアドレスは、テンプレートのコミットの作者にする。GitHub に作った後は、ファクトリーが消せないので、作る前に読む。
 * 読めなければ(ないか、使えない形)、何も作らずに `git_identity_unusable` を返し、枠も取らない。
 * テンプレートは、要求のたびに読む(`ExtensionTemplate.prepare`)。読めなければ、何も作らずに `template_unreadable` を返す。
 * 同じプロダクトの作る操作は、同時に1つだけ動く。2つ目は、`occupied` を返し、gh を動かさない。
 * 新しい作業の開始を止めている間(`hold`)は、何も読まず、何も作らず、`factory_held` を返す。リポジトリを作るのは、GitHub への書き込みだからである。
 * 更新の前の確かめが、書き込みの途中を見落とさないよう、作る直前(枠を取る前)にも確かめる。作った後の手順は、止めない。
 * 作った後の手順で、どんな例外が出ても、`not_linked` にする。例外は外へ出さず、記録に残す。
 * 結ぶのは、`set-product-extension` と同じ道で、結んでいるものがないときだけに限る(`ifEmpty`)。
 * 持ち主と権限の確かめ、作業するリポジトリと兼ねない決まり、忘れる記憶、着手の確かめは、そちらがそのまま行う。
 *
 * 作ったリポジトリは、どの失敗でも消さない。
 * - テンプレートを push できなくても、結んで成功を返す(`templatePushed` が false)。設定の画面の行が、コミットがないことを案内する
 * - 作った後に結べなければ、作ったリポジトリの名前を持つ `not_linked` を返す。利用者が、結ぶか消す
 * - 作ったかどうか分からなければ、`unconfirmed` を返す
 *
 * 上限は、ローリングの1時間に `EXTENSION_REPOSITORY_CREATION_LIMIT` 回まで。メモリにだけ持ち、サーバーを起こし直すと消える。
 * 数えるのは、作ったか、作ったかもしれない試みだけで、GitHub が確かに断った試みは数えない。
 * 枠は gh を呼ぶ前に取る。同時に届いた要求が、上限を超えて作れないようにするため。
 * 上限と名前の決まりの SSOT は、`domain/extension-repository.ts` である。
 *
 * @param deps プロダクトの保存先と、リポジトリを作る道具と、新しい作業の開始を止めている印と、名前で引く GitHub への問い合わせと、利用者の git の名前を読む道具と、テンプレートを push する道具と、設定の保存先と、
 *   結ぶユースケースと、時計と、記録を残す関数(テンプレートを push できなかったことと、結べなかったことを残す)。
 * @returns リポジトリを作る関数。
 */
export function createCreateExtensionRepository(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly creator: ExtensionRepositoryCreator;
  /** 新しい作業の開始を止めているか。止めている間は、リポジトリを作らない。 */
  readonly hold: Pick<FactoryHold, "active">;
  readonly github: Pick<GithubRepositories, "findByName">;
  readonly git: Pick<GitWorkspace, "readIdentity">;
  readonly template: ExtensionTemplate;
  /** テンプレートのコミットに付ける署名を、作る時点の設定から読む。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly link: SetProductExtension;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly logError: (message: string, error: unknown) => void;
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

  // 作っている最中のプロダクト。同じプロダクトへの2つ目の要求が、もう1つリポジトリを作って、結べないまま残さないための印。
  const inFlight = new Set<string>();

  // 作った後の手順(テンプレートの push、名前で引く、結ぶ)。どこで例外が出ても、作ったリポジトリの名前を持つ `not_linked` にする。
  async function finish(
    productId: string,
    created: string,
    push: (fullName: string) => Promise<TemplatePushAnswer>,
  ): Promise<CreateExtensionRepositoryResult> {
    let fullName = created;
    let templatePushed = false;
    try {
      // 結べなくても、テンプレートは、作ったリポジトリに入れておく。
      const pushed = await push(created);
      if (!pushed.ok) {
        deps.log(`Failed to push the template to ${created}: ${pushed.detail}`);
      }
      templatePushed = pushed.ok;
      const answer = await deps.github.findByName(created);
      const repository = answer.ok ? answer.value.repository : null;
      if (repository === null) {
        deps.log(
          `Created ${created} but could not link it: ${
            answer.ok ? "not_found" : answer.failure
          }`,
        );
        return { ok: false, reason: "not_linked", fullName, templatePushed };
      }
      fullName = repository.fullName;
      const linked = await deps.link(productId, {
        githubId: repository.githubId,
        ifEmpty: true,
      });
      if (!linked.ok) {
        deps.log(`Created ${fullName} but could not link it: ${linked.reason}`);
        return { ok: false, reason: "not_linked", fullName, templatePushed };
      }
      return { ok: true, fullName, templatePushed };
    } catch (error) {
      // 作ったリポジトリは残っている。例外を外へ出さず、名前を持つ結果にして、利用者が結ぶか消せるようにする。
      deps.logError(
        `Created ${fullName} but a step after creating it threw:`,
        error,
      );
      return { ok: false, reason: "not_linked", fullName, templatePushed };
    }
  }

  async function create(
    productId: string,
    rawName: string,
  ): Promise<CreateExtensionRepositoryResult> {
    const name = parseExtensionRepositoryName(rawName);
    if (!name.ok) {
      return {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", ...name.error }],
      };
    }
    // 何も作る前に、テンプレートのコミットの作者を読む。GitHub に作った後では、取り消せないため。枠も取らない。
    let author: GitIdentity;
    try {
      author = await deps.git.readIdentity();
    } catch (error) {
      deps.logError("Cannot read the git identity of the user:", error);
      return { ok: false, reason: "git_identity_unusable" };
    }
    // 何も作る前に、テンプレートを読めるかを確かめる。読めなければ、空のリポジトリを作らない。枠も取らない。
    let prepared: TemplatePreparation;
    try {
      prepared = deps.template.prepare(
        author,
        deps.settings.get().commitSignature,
      );
    } catch (error) {
      deps.logError("Cannot read the bundled template:", error);
      return { ok: false, reason: "template_unreadable" };
    }
    if (!prepared.ok) {
      deps.log(`Cannot read the bundled template: ${prepared.detail}`);
      return { ok: false, reason: "template_unreadable" };
    }
    // 作る前の await(git の名前の読み出し)の間に、止める頼みが来たかもしれない。枠を取る前に、もう一度確かめる。
    if (deps.hold.active()) return { ok: false, reason: "factory_held" };
    const releaseSlot = takeSlot();
    if (releaseSlot === undefined) {
      return {
        ok: false,
        reason: "rate_limited",
        limit: EXTENSION_REPOSITORY_CREATION_LIMIT,
      };
    }
    let created: CreateRepositoryAnswer;
    try {
      created = await deps.creator.createPrivate(name.argument);
    } catch (error) {
      // 作ったかどうか分からない。枠は返さない。
      deps.logError("gh repo create threw:", error);
      return { ok: false, reason: "unconfirmed" };
    }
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
    return finish(productId, created.fullName, prepared.push);
  }

  return async (productId, input) => {
    if (deps.hold.active()) return { ok: false, reason: "factory_held" };
    const product = deps.products.findById(productId);
    if (product === undefined) return { ok: false, reason: "not_found" };
    if (product.extension !== null) return { ok: false, reason: "occupied" };
    // 同じプロダクトの作る操作が動いているときは、結んだ後と同じに断る。2つ目は、gh を動かさない。
    if (inFlight.has(productId)) return { ok: false, reason: "occupied" };
    inFlight.add(productId);
    try {
      return await create(productId, input.name);
    } finally {
      inFlight.delete(productId);
    }
  };
}
