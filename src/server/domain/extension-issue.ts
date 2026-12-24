import {
  type ExtensionError,
  foldName,
  type NamedItem,
  type StageExtensions,
} from "@/server/domain/extension";
import { MAX_REPORTED_ISSUES } from "@/server/domain/reported-issues";

// 誤りの場所の、パスの長さの上限。パスの名前はリポジトリの側が決めるので、記録が膨らまないよう切る。
const MAX_ISSUE_FILE_LENGTH = 200;

/**
 * 拡張リポジトリの誤りの種類の一覧。
 *
 * - `not_json`: JSON として読めない
 * - `invalid_shape`: JSON だが、形が合わない
 * - `invalid_rule`: 権限の規則が、エージェントの受け付ける形でない
 * - `symlink`: シンボリックリンクで、中身を読めない
 * - `submodule`: サブモジュールで、中身を読めない
 * - `unreadable`: コミットにあるのに、中身を読めない
 * - `missing_skill_file`: skill のフォルダに `SKILL.md` がない
 * - `missing_hooks_file`: `hooks/` のフォルダに `hooks.json` がない
 * - `missing_hook_script`: フックのコマンドが指すスクリプトが、`hooks/` の下の通常のファイルとして、見つからない(指し方が、確かめられない形のときも含む)
 * - `unexpected_entry`: 部品だけを置くフォルダに、部品でないものがある
 * - `not_a_folder`: フォルダのはずの `skills`、`agents`、`methods` が、ファイルである
 * - `misspelled_name`: 読む名前と、書き方だけ違う。ファイルとフォルダは、大文字と小文字だけ違う(`Settings.json`、`Skills/` など)。`settings.json` と `mcp.json` の、読むキーの代わりのキー(`settings.json:permission` など)も含む
 * - `unknown_method`: `methods/` に、差し替えられる手法のファイルの名前でないものがある
 * - `method_too_long`: 手法のファイルが、長さの上限を超える
 * - `reserved_name`: 本体が予約した名前を使っている
 * - `colliding_name`: 別の部品と、綴りだけが違い、同じフォルダやファイルになる
 */
export const EXTENSION_PROBLEMS = [
  "not_json",
  "invalid_shape",
  "invalid_rule",
  "symlink",
  "submodule",
  "unreadable",
  "missing_skill_file",
  "missing_hooks_file",
  "missing_hook_script",
  "unexpected_entry",
  "not_a_folder",
  "misspelled_name",
  "unknown_method",
  "method_too_long",
  "reserved_name",
  "colliding_name",
] as const;

/** 拡張リポジトリの誤りの種類。 */
export type ExtensionProblem = (typeof EXTENSION_PROBLEMS)[number];

/**
 * 拡張リポジトリの、誤りの1か所。
 *
 * ファイルの中身は持たない。リポジトリが書いた文を、画面とログへ出さないため。
 */
export type ExtensionIssue = {
  /** 拡張リポジトリの直下からのパス。長ければ切ってある。 */
  readonly file: string;
  readonly problem: ExtensionProblem;
};

/** 誤りの場所の並び。持つ件数には上限(`MAX_REPORTED_ISSUES`)がある。超えた分は、件数だけを持つ。 */
export type ExtensionIssues = {
  /** 見つかった順の、上限までの場所。 */
  readonly items: readonly ExtensionIssue[];
  /** 上限を超えて、`items` に入れなかった件数。なければ 0。 */
  readonly omitted: number;
};

/**
 * 誤りの場所を、上限までに絞る。
 *
 * @param issues 見つかった順の、すべての誤りの場所。
 * @returns 上限までの場所と、超えた件数。パスは長さの上限で切る。
 */
export function boundIssues(
  issues: readonly ExtensionIssue[],
): ExtensionIssues {
  const items = issues.slice(0, MAX_REPORTED_ISSUES).map((issue) => ({
    file: issue.file.slice(0, MAX_ISSUE_FILE_LENGTH),
    problem: issue.problem,
  }));
  return { items, omitted: issues.length - items.length };
}

/**
 * キーを、読むキーと取り違えやすい書き方かを比べるための形にする。
 *
 * 大文字と小文字、`-`、`_` の違いを無くす。
 *
 * @param key JSON のキー。
 * @returns 比べる形。
 */
export function keyShape(key: string): string {
  return key.toLowerCase().replaceAll(/[-_]/g, "");
}

const PROBLEM_TEXTS: Readonly<Record<ExtensionProblem, string>> = {
  not_json: "is not valid JSON",
  invalid_shape: "does not have the expected shape",
  invalid_rule: "has a permissions rule that is not valid",
  symlink: "is a symbolic link",
  submodule: "is a submodule",
  unreadable: "could not be read",
  missing_skill_file: "has no SKILL.md",
  missing_hooks_file: "has no hooks.json",
  missing_hook_script: "calls a script it cannot find as a file under hooks/",
  unexpected_entry: "is not a part the extension reads",
  not_a_folder: "is not a folder",
  misspelled_name: "is spelled differently from the name the extension reads",
  unknown_method: "is not the name of a method file that can be replaced",
  method_too_long: "is longer than a method file may be",
  reserved_name: "uses a name reserved by the factory",
  colliding_name:
    "has a name that differs from another part only in case or form",
};

/**
 * 誤りの1か所を、実行の失敗の詳細に書く、短い英語の文にする。
 *
 * @param issue 誤りの1か所。
 */
export function extensionIssueText(issue: ExtensionIssue): string {
  return `${issue.file} ${PROBLEM_TEXTS[issue.problem]}`;
}

// 段の、`name` と同じ名前(`foldName` で比べる)の部品の場所。
function partFiles(stage: StageExtensions, name: string): string[] {
  const same = (item: NamedItem) => foldName(item.name) === foldName(name);
  return [
    ...stage.skills.filter(same).map((item) => item.source),
    ...stage.agents.filter(same).map((item) => item.source),
    ...(Object.keys(stage.mcpServers).some(
      (server) => foldName(server) === foldName(name),
    )
      ? ["mcp.json"]
      : []),
  ];
}

/**
 * 段を重ねたときのエラーのうち、`stage` が起こしたものを、誤りの場所にする。
 *
 * 予約した名前を使ったものと、綴りだけが違う部品どうしが、当たる。
 * 部品の場所は、skill とサブエージェントの `source` と、MCP の設定のファイル(`mcp.json`)である。
 *
 * @param errors `mergeExtensions` が返したエラー。
 * @param stage 場所を探す段。プロダクトの拡張。
 * @returns 誤りの場所。
 */
export function mergeErrorIssues(
  errors: readonly ExtensionError[],
  stage: StageExtensions,
): ExtensionIssue[] {
  return errors.flatMap((error): ExtensionIssue[] => {
    if (error.kind === "reserved_name") {
      return error.stage === stage.stage
        ? partFiles(stage, error.name).map((file) => ({
            file,
            problem: "reserved_name",
          }))
        : [];
    }
    const items = error.part === "skill" ? stage.skills : stage.agents;
    return [
      ...(error.stage === stage.stage ? [error.name] : []),
      ...(error.otherStage === stage.stage ? [error.other] : []),
    ].flatMap((name) =>
      items
        .filter((item) => item.name === name)
        .map((item) => ({ file: item.source, problem: "colliding_name" })),
    );
  });
}
