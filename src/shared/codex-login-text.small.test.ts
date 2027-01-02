import { expect, test } from "bun:test";

import { codexLoginSentence } from "@/shared/codex-login-text";

test.each([
  ["logged_in", "ログインしています"],
  ["logged_out", "ログインしていません"],
  [
    "missing",
    "codex が見つかりません。Codex CLI を入れるか、サーバーの PATH を確認してください。",
  ],
  ["unread", "ログインを確認できません。原因は、サーバーのログに出ます。"],
] as const)("tells the state of the login of codex (%s)", (state, text) => {
  expect(codexLoginSentence(state)).toBe(text);
});
