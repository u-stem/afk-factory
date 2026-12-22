import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 見るためのリポジトリで動かす git に付ける、環境変数。
 *
 * 利用者とシステムの設定、システムの属性を読ませない。
 * `diff.noprefix` などで差分の形が変わり、`* -diff` などで差分が省かれるため。
 * 利用者の属性(`~/.config/git/attributes`)は、見るためのリポジトリの設定で外す(`writeIsolatedView`)。
 * 置き換えのオブジェクト(`refs/replace/`)も使わせない。エージェントが複製に書くと、走査するコミットや除外のファイルを差し替えられるため。
 * 見るためのリポジトリには参照がないので、置き換えは元から効かない。変数は、その前提が崩れたときのために足す。
 */
export const ISOLATED_GIT_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
};

/**
 * 複製のオブジェクトだけを借りる、空の bare リポジトリを、git を起動せずに書く。
 *
 * 複製の設定、`info/attributes`、直下の `.betterleaks.toml` と `.betterleaksignore` を、git と Betterleaks に読ませないため。
 * エージェントは複製にも書ける。
 * 複製の `objects/info` には、commit-graph も置ける。
 * git は commit-graph の親と木を、オブジェクトと照らさずに信じるので、偽の親でマージのコミットを隠せる。
 * 見るためのリポジトリは alternates で複製の `objects/info` を読むので、設定で commit-graph を読まないようにする。
 * `core.attributesFile` は、利用者の属性のファイルを読ませないために、空にする。
 * `advice.graftFileDeprecated` は、`gitEnv` が渡す `GIT_GRAFT_FILE` に git が付ける助言を、標準エラーに出させないために切る。git が失敗したときの詳細に、助言が混ざるため。
 * 使い終わったら、呼ぶ側がフォルダごと消す。
 *
 * @param view 書くフォルダ。まだないこと。親のフォルダはあること。
 * @param clone bare の複製のフォルダ。
 */
export function writeIsolatedView(view: string, clone: string): void {
  mkdirSync(join(view, "objects", "info"), { recursive: true });
  mkdirSync(join(view, "refs"));
  writeFileSync(join(view, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(
    join(view, "config"),
    "[core]\n\trepositoryformatversion = 0\n\tbare = true\n\tattributesFile = /dev/null\n\tcommitGraph = false\n[advice]\n\tgraftFileDeprecated = false\n",
  );
  writeFileSync(
    join(view, "objects", "info", "alternates"),
    `${join(clone, "objects")}\n`,
  );
}
