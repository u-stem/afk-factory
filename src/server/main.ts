import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { serve } from "bun";
import index from "@/client/index.html";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createListWorkItems } from "@/server/application/list-work-items";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import {
  type AppDatabase,
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { createApi } from "@/server/presentation/api";

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");

// 正しい入力の最大は、エスケープを含めても約 250KB である。
const MAX_REQUEST_BODY_BYTES = 512 * 1024;

// bun --hot は main.ts を評価し直すが、globalThis は残る。
// 前の評価で開いた接続をここに置き、評価し直すときに閉じる。
// import.meta.hot は bun --hot のサーバー側では undefined なので使えない（Bun 1.4.5 で確認）。
const DATABASE_SLOT = Symbol.for("afk-factory.database");

const previous: unknown = Reflect.get(globalThis, DATABASE_SLOT);
if (previous instanceof Database) previous.close();

function openOrExit(path: string): AppDatabase {
  try {
    // 開発用の DB は、合わなくなったら作り直すので退避しない。
    return openDatabase(path, {
      backup: process.env.NODE_ENV === "production",
    });
  } catch (error) {
    // 待ち受けを始める前に終える。壊れた DB や、適用漏れのまま動かさないため。
    console.error(`Failed to open the database at ${path}:`, error);
    // 開発用の DB は使い捨てなので、合わなくなったら作り直し方を示す。黙って消しはしない。
    // db:reset が断る場所（data/ の外、:memory:、本番モード）では示さない。
    if (
      error instanceof MigrationMismatchError &&
      resetRefusalOnDisk(process.env, REPOSITORY_ROOT, path) === undefined
    ) {
      console.error(
        "The development database does not match the code's migrations. Recreate it with `bun run db:reset`.",
      );
    }
    process.exit(1);
  }
}

const db = openOrExit(
  resolveDatabasePath(process.env, REPOSITORY_ROOT, homedir()),
);
Reflect.set(globalThis, DATABASE_SLOT, db.$client);

const repository = createSqliteWorkItemRepository(db);
const api = createApi({
  addWorkItem: createAddWorkItem({
    repository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  listWorkItems: createListWorkItems({ repository }),
  getWorkItem: createGetWorkItem({ repository }),
});
const handleApi = (request: Request) => api.fetch(request);

const server = serve({
  // ループバックだけで待ち受ける。Bun の既定の 0.0.0.0 だと、LAN に公開されてしまう。
  hostname: "127.0.0.1",

  maxRequestBodySize: MAX_REQUEST_BODY_BYTES,

  routes: {
    // 未知の API のパスも Hono が JSON の 404 を返す。SPA の HTML に流さない。
    "/api": handleApi,
    "/api/*": handleApi,
    "/*": index,
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`🚀 Server running at ${server.url}`);
