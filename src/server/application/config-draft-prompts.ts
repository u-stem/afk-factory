import type { DraftIssue } from "@/server/application/ports/config-draft-format";

/**
 * 案作りで、エージェントに頼む仕事の文。読むだけの実行が、データとして扱う頼みとファイルの一覧の後に置く。
 *
 * 決まりは docs/factory/preparation.md の「頼み方」と、docs/guide/repositories.md の検証のコマンドの決まりに揃える。
 */
export const DRAFT_TASK = [
  "このリポジトリの `.afk-factory/config.json` の案を作り、決まった形で答えてください。ファクトリーは、この案を人に見せ、人が承認するまで、どのコマンドも流しません。",
  "",
  "決まり:",
  "- `setup` は、検証の前に一度流すコマンドです。依存は、ロックファイルを守る形で入れてください（例: `bun install --frozen-lockfile`、`npm ci`）。",
  "- `checks` は、検証のコマンドです。名前は英数字と `.`、`_`、`-` で 40 字までにしてください。ファイルを書き換えるもの（`--fix`、`--write` など）は入れないでください。",
  "- この Mac の上で、secrets も外のサービスもなしに動くコマンドだけにしてください。CI でだけ動くものや、secrets、外のサービスが要るものは、`excluded` に理由と一緒に入れてください。",
  "- 既にあるスクリプト（`package.json` の `scripts`、`Makefile` など）があれば、それを優先してください。",
  "- 検証にサーバーが要るなら、そのコマンドの中で起動して止めてください。",
  "- コマンドに、シェルの記号（; & | $ ` < > ( ) \\ ' \"）を使わないでください。使ったコマンドは、ファクトリーが案から外します。",
  "- コマンドは、印字できる ASCII だけで、1つ 200 字までにしてください。",
  "- コマンドごとに、選んだ理由（`reason`）と、出どころ（`source`。読んだファイルのパスと、その中の場所。例: パス `package.json`、場所 `scripts.test`）を書いてください。出どころのパスは、上の一覧にあるパスだけにしてください。",
  "- `prTemplate` は PR のテンプレートのパスです。なければ null にしてください。",
  "- `protectedPaths` は、変えたら人の確認が要るパスの glob です。なければ空にしてください。",
].join("\n");

/**
 * 形に合わない答えを、同じセッションで直させる指示を作る。
 *
 * 載せるのは、誤りの場所(スキーマの鍵と配列の番号)と種類(zod の code)だけである。エージェントの文を、区切りの外に載せないため。
 *
 * @param issues 形に合わない場所。
 * @returns 指示の文。
 */
export function draftFixPrompt(issues: readonly DraftIssue[]): string {
  return [
    "前の答えは、決まった形に合いませんでした。次の場所を直して、もう一度、同じ形で答えてください。",
    ...issues.map((issue) => `- ${draftIssueText(issue, "(全体)")}`),
  ].join("\n");
}

/**
 * 形に合わない場所を、`場所: 種類` の1つの文にする。
 *
 * 直させる指示と、失敗の詳しい文の両方が使い、形をここで揃える。
 *
 * @param issue 形に合わない場所。
 * @param root 場所が空(案の全体)のときに代わりに書く文。
 * @returns 場所と種類の文。
 */
export function draftIssueText(issue: DraftIssue, root: string): string {
  return `${issue.path === "" ? root : issue.path}: ${issue.code}`;
}
