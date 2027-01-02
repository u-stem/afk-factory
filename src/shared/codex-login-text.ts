import type { Factory } from "@/shared/api-types";

type CodexLoginState = NonNullable<Factory["codexLogin"]>["state"];

const SENTENCES: Readonly<Record<CodexLoginState, string>> = {
  logged_in: "ログインしています",
  logged_out: "ログインしていません",
  missing:
    "codex が見つかりません。Codex CLI を入れるか、サーバーの PATH を確認してください。",
  unread: "ログインを確認できません。原因は、サーバーのログに出ます。",
};

/**
 * codex のログインの状態を、画面と CLI に出す文にする。
 *
 * ログインすれば解けるのは `logged_out` だけなので、ほかの状態には、ログインのコマンドを添えない。
 *
 * @param state サーバーが答えた状態。
 */
export function codexLoginSentence(state: CodexLoginState): string {
  return SENTENCES[state];
}
