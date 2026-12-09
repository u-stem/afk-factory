import type { ExtensionRepositoryRefusal } from "@/server/domain/extension-repository";
import type { GhFailure } from "@/server/domain/gh-failure";

/**
 * 非公開のリポジトリを作った結果。
 *
 * `refused` は、確かに作られていないこと。GitHub が断ったか、GitHub に届かなかったことを、`code` に持つ。
 * `unknown` は、作られたかどうか分からないこと(時間切れ、答えが読めない失敗など)。呼ぶ側は、作られたかもしれないものとして扱う。
 */
export type CreateRepositoryAnswer =
  | { readonly ok: true; readonly fullName: string }
  | {
      readonly ok: false;
      readonly outcome: "refused";
      readonly code: ExtensionRepositoryRefusal | GhFailure;
    }
  | { readonly ok: false; readonly outcome: "unknown" };

/**
 * GitHub に、リポジトリを作る。
 *
 * 作るのは、非公開のリポジトリだけである。公開か、非公開かを、呼ぶ側は選べない。
 * 認証は外の道具(`gh`)に任せ、ファクトリーは秘密の情報を持たない。例外は投げない。ネットワークを使うので、数秒かかることがある。
 */
export interface ExtensionRepositoryCreator {
  /**
   * 利用者のアカウントか、指定した組織の下に、空の非公開のリポジトリを作る。
   *
   * @param argument `name` か `owner/name`。`parseExtensionRepositoryName` が決まりを確かめた値だけを渡す。
   */
  createPrivate(argument: string): Promise<CreateRepositoryAnswer>;
}
