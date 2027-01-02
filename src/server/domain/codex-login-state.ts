/**
 * ファクトリー専用のフォルダの、codex のログインの状態。
 *
 * - `logged_in`: ログインしている
 * - `logged_out`: ログインしていない
 * - `missing`: サーバーから codex が見つからない
 * - `unread`: 時間内に終わらないなどで、読めなかった
 */
export const CODEX_LOGIN_STATES = [
  "logged_in",
  "logged_out",
  "missing",
  "unread",
] as const;

export type CodexLoginState = (typeof CODEX_LOGIN_STATES)[number];
