import type { GhFailure } from "@/server/domain/gh-failure";

/**
 * 新しい拡張リポジトリに push するテンプレートのファイル。`templates/product-extension/` の直下にある、これだけである。
 *
 * テンプレートのフォルダは、このファイルだけを持つ。足りないファイルか、ほかの項目があれば、テンプレートを読めないものとして扱う。
 * 画面のダイアログが、作る前に、push するファイルとして言う名前も、同じ並びである。
 * 画面(`client`)は server を import できないので、ダイアログは同じ並びを自分で持ち、`tools/templates` のテストが突き合わせる。
 */
export const EXTENSION_TEMPLATE_FILES = ["README.md", "settings.json"] as const;

/** リポジトリの名前の長さの上限。GitHub の上限と同じ。 */
export const EXTENSION_REPOSITORY_NAME_MAX_LENGTH = 100;

/** owner の名前の長さの上限。GitHub のユーザーと組織の名前の上限と同じ。 */
const OWNER_MAX_LENGTH = 39;

/**
 * 画面から新しく作れる拡張リポジトリの数の上限。ローリングの1時間(`EXTENSION_REPOSITORY_WINDOW_MS`)あたり。
 *
 * この操作は、タスクを介さずに GitHub へ作る、ファクトリーで唯一の経路である。
 * ループバックの API は、この Mac のほかのプロセスも叩けるので、作る数をサーバーで抑える。
 * 数えるのは、作ったか、作ったかもしれない試みだけである。GitHub が確かに断った試みは数えない。
 */
export const EXTENSION_REPOSITORY_CREATION_LIMIT = 5;

/** `EXTENSION_REPOSITORY_CREATION_LIMIT` を数える、ローリングの時間(ミリ秒)。 */
export const EXTENSION_REPOSITORY_WINDOW_MS = 60 * 60 * 1000;

// owner は英数字とハイフンだけで、先頭はハイフンにしない。ハイフンで始まる値は、gh にオプションと読まれうるため。
const OWNER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

// 名前は英数字と `.`、`_`、`-` だけで、先頭はハイフンにしない(理由は owner と同じ)。
// 名前の終わりに置かない文字列。GitHub は、`.git` を取り除き、`.wiki` を予約している。大文字と小文字は区別しない。
const RESERVED_SUFFIX = /\.(?:git|wiki)$/i;

const NAME_PATTERN = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

/**
 * 名前の入力を受け付けない理由。
 *
 * `required` は空であること、`too_long` は名前が `max` 文字を超えること、
 * `invalid_format` はスラッシュが2つ以上あるか、owner か名前が空であること、
 * `invalid_owner` と `invalid_name` は、使えない文字か形を含むことを表す。
 */
export type ExtensionRepositoryNameError =
  | { readonly code: "required" }
  | { readonly code: "too_long"; readonly max: number }
  | { readonly code: "invalid_format" }
  | { readonly code: "invalid_owner" }
  | { readonly code: "invalid_name" };

/**
 * GitHub が作ることを断った理由。
 *
 * `name_taken` は同じ名前のリポジトリが既にあること、`owner_denied` は owner がないか、その owner に作る権限がないこと、
 * `rejected` はそれ以外で、GitHub が HTTP の 4xx で作ることを断ったことを表す。どれも、確かに作られていない。
 */
export type ExtensionRepositoryRefusal =
  "name_taken" | "owner_denied" | "rejected";

/**
 * 拡張リポジトリを作れなかった理由で、名前の欄に出すもの。API の本文に、そのまま載る。
 *
 * 欄の名前は `name` にする。結ぶ欄(`extension`)と取り違えないため。
 */
export type ExtensionRepositoryFieldError =
  | ({ readonly field: "name" } & ExtensionRepositoryNameError)
  | {
      readonly field: "name";
      readonly code: ExtensionRepositoryRefusal | GhFailure;
    };

/** 決まりに合う名前。`argument` は、gh に渡す `owner/name` か `name`。 */
export type ExtensionRepositoryName = {
  readonly ok: true;
  /** 組織などの owner。省くと、ログインしているユーザーの下に作る。 */
  readonly owner: string | null;
  readonly name: string;
  readonly argument: string;
};

/**
 * 新しい拡張リポジトリの名前の入力を読む。
 *
 * 前後の空白を除いて、`name` か `owner/name` の形に読む。決まりは次のとおりである。
 * - スラッシュは1つまで。owner と名前のどちらも空にしない
 * - owner は英数字とハイフンだけで、先頭はハイフンにしない。39文字まで
 * - 名前は英数字と `.`、`_`、`-` だけで、先頭はハイフンにしない。100文字まで
 * - 名前は、`.` だけの並びにも、`.git` と `.wiki` の終わりにもしない。終わりの大文字と小文字は区別しない(`.wiki` は GitHub が予約している)
 *
 * 空白、`..`、パスの区切り、先頭のハイフンは、どこにも入らない。gh の引数とリポジトリのパスに、そのまま使えるため。
 * 文字の決まりを先に見て、長さは、文字が決まりに合う名前にだけ見る。
 *
 * @param raw 入力欄の文字。
 * @returns 読んだ owner と名前。決まりに合わなければ、理由。
 */
export function parseExtensionRepositoryName(
  raw: string,
):
  ExtensionRepositoryName | { ok: false; error: ExtensionRepositoryNameError } {
  const input = raw.trim();
  if (input === "") return refuse({ code: "required" });
  const slash = input.indexOf("/");
  const owner = slash === -1 ? null : input.slice(0, slash);
  const name = slash === -1 ? input : input.slice(slash + 1);
  if (input.split("/").length > 2 || owner === "" || name === "") {
    return refuse({ code: "invalid_format" });
  }
  if (
    owner !== null &&
    (!OWNER_PATTERN.test(owner) || owner.length > OWNER_MAX_LENGTH)
  ) {
    return refuse({ code: "invalid_owner" });
  }
  if (
    !NAME_PATTERN.test(name) ||
    /^\.+$/.test(name) ||
    RESERVED_SUFFIX.test(name)
  ) {
    return refuse({ code: "invalid_name" });
  }
  if (name.length > EXTENSION_REPOSITORY_NAME_MAX_LENGTH) {
    return refuse({
      code: "too_long",
      max: EXTENSION_REPOSITORY_NAME_MAX_LENGTH,
    });
  }
  return {
    ok: true,
    owner,
    name,
    argument: owner === null ? name : `${owner}/${name}`,
  };
}

function refuse(error: ExtensionRepositoryNameError) {
  return { ok: false, error } as const;
}
