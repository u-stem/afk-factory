import { code, plain, type TextPart } from "@/client/lib/text-parts";
import type { ExtensionIssue } from "@/shared/api-types";

// 悪いところの種類ごとの、パスの後ろに続ける文。
const PROBLEM_TEXTS = {
  not_json: " を JSON として読めません",
  invalid_shape: " の形が違います",
  invalid_rule: " にエージェントが受け付けない権限の規則があります",
  symlink: " はシンボリックリンクです",
  submodule: " はサブモジュールです",
  unreadable: " を読めません",
  missing_skill_file: " に SKILL.md がありません",
  missing_hooks_file: " に hooks.json がありません",
  missing_hook_script:
    " が呼ぶスクリプトを hooks/ の下のファイルとして見つけられません",
  unexpected_entry: " は skill でもサブエージェントでもありません",
  not_a_folder: " はフォルダではありません",
  misspelled_name:
    " は拡張が読む名前と書き方だけ違います（大文字と小文字、ハイフン、アンダースコアなど）",
  unknown_method: " は差し替えられる手法のファイルの名前ではありません",
  method_too_long: " は手法のファイルの字数の上限を超えています",
  reserved_name: " の名前はファクトリーが使うので使えません",
  colliding_name: " は大文字と小文字だけ違う部品と、同じ名前になります",
} as const satisfies Record<ExtensionIssue["problem"], string>;

/**
 * 拡張リポジトリの悪いファイル1か所を、知らせの帯の文の下に並べる1行の、文の片にする。
 *
 * パスは、拡張リポジトリが決めた名前なので、コードの字体で出し、文に埋め込まずに、名前の片として渡す(`TextParts`)。
 *
 * @param issue 悪いファイルの1か所。
 * @returns 1行の文の片。
 */
export function extensionIssueText(issue: ExtensionIssue): readonly TextPart[] {
  return [code(issue.file), plain(PROBLEM_TEXTS[issue.problem])];
}
