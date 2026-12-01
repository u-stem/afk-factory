// drizzle-kit の設定。`bun run db:generate` が読む。
// テーブル定義から、マイグレーションの SQL を作る。
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/server/infrastructure/db/schema.ts",
  out: "./src/server/infrastructure/db/migrations",
});
