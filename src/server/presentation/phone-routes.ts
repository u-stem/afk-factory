/**
 * デバイスの入口に出す、API の操作。ここにない操作は、デバイスからは届かない。
 *
 * 後から API に足した操作も、ここに足すまでは出ない。出すか出さないかは、`src/entry-parity.medium.test.ts` で必ず決める。
 * 出さないのは、作業の歯止めを変える操作と、この Mac の設定を変える操作である。
 * 自動進行の入切だけは、`PATCH /factory/settings` を狭めて出す(`phone-api.ts`)。
 *
 * 書き方は、`routes/` のパスから `/api` を除いたものと、HTTP のメソッドである。
 */
export const PHONE_ROUTES: ReadonlySet<string> = new Set([
  // 読む
  "GET /work-items",
  "GET /work-items/done",
  "GET /work-items/finished-works",
  "GET /work-items/open-matches",
  "GET /work-items/leftover-issues",
  "GET /work-items/:id",
  "GET /work-items/:id/images/:imageId",
  "GET /work-items/:id/runs",
  "GET /work-items/:id/sandbox",
  "GET /work-items/:id/runs/:runId/ci-files",
  "GET /work-items/:id/runs/:runId/ci-files/content",
  "GET /work-items/:id/runs/:runId/log",
  "GET /work-items/:id/runs/:runId/recording",
  "GET /work-items/:id/runs/:runId/mockup",
  "GET /work-items/:id/runs/:runId/screenshots/mockup",
  "GET /work-items/:id/runs/:runId/screenshots/:screen/:width",
  "GET /products",
  "GET /products/:id",
  "GET /repository-setups",
  "GET /scheduled-checks",
  "GET /products/:id/scheduled-checks",
  "GET /factory",
  "GET /metrics",
  "GET /metrics/series",
  "GET /repeated-failures",
  "GET /audit-proposals",
  "GET /audit-proposals/:number",
  "GET /audit-proposals/:number/draft",
  "GET /audit-defects",
  "GET /audit-defects/:number",
  "GET /setting-changes",
  "GET /away/last",

  // フィルターを保存する
  "GET /saved-filters",
  "POST /saved-filters",
  "PATCH /saved-filters/:id",
  "DELETE /saved-filters/:id",

  // タスクを足す、直す
  "POST /work-items",
  "POST /work-items/with-images",
  "PATCH /work-items/:id",
  "DELETE /work-items/:id",
  "DELETE /work-items/:id/images/:imageId",
  "POST /work-items/:id/restore",
  "POST /work-items/:id/move",

  // 進め方を変える
  "POST /work-items/:id/hold",
  "POST /work-items/:id/release",
  "POST /work-items/:id/pause",
  "POST /work-items/:id/resume",
  "POST /work-items/:id/cancel",
  "POST /work-items/:id/uncancel",
  "POST /work-items/:id/retry",
  "POST /work-items/:id/close-and-retry",
  "POST /work-items/:id/close-and-cancel",
  "POST /github-intake",
  "POST /away",
  "POST /away/return",

  // 人の判断
  "POST /work-items/:id/continue",
  "POST /work-items/:id/complete-no-change",
  "POST /work-items/:id/confirm",
  "POST /work-items/:id/leftover-issue",
  "POST /work-items/:id/review-post",
  "POST /work-items/:id/rereview",
  "POST /work-items/:id/audit",
  "POST /work-items/:id/issue-changes/ack",
  "POST /work-items/:id/change-request",
  "DELETE /work-items/:id/change-request",
  "POST /work-items/:id/conflict-resolution",
  "POST /work-items/:id/runs/:runId/requirements-approval",
  "POST /work-items/:id/runs/:runId/requirements-redo",
  "POST /work-items/:id/runs/:runId/design-approval",
  "POST /work-items/:id/runs/:runId/design-redo",
  "POST /work-items/:id/runs/:runId/mockup-redo",
  "PATCH /work-items/:id/runs/:runId",
  "PATCH /audit-proposals/:number",
  "PATCH /audit-defects/:number",

  // アシスタント
  "POST /assistant/questions",
]);
