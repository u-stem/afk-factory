import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";

import { serve } from "bun";

import index from "@/client/index.html";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { createPurgeDeletedWorkItems } from "@/server/application/purge-deleted-work-items";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import {
  type AppDatabase,
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import {
  InvalidPortError,
  isAddressInUseError,
  resolveListenPort,
} from "@/server/infrastructure/listen-port";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { createApi } from "@/server/presentation/api";

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");

// 正しい入力の最大は、エスケープを含めても約 250KB である。
const MAX_REQUEST_BODY_BYTES = 512 * 1024;

// bun --hot は main.ts を評価し直すが、globalThis は残る。
// 前の評価で開いた接続をここに置く。
// 新しい接続でルートを切り替えてから閉じる。閉じてから切り替えると、その間のリクエストが閉じた接続に届く。
// import.meta.hot は bun --hot のサーバー側では undefined なので使えない（Bun 1.4.5 で確認）。
const DATABASE_SLOT = Symbol.for("afk-factory.database");

// 前の評価で始めた掃除の予定を止める関数を、ここに置く。
// 残すと、閉じた接続で掃除が走り続け、評価し直すたびに予定が増えるため。
const PURGE_SLOT = Symbol.for("afk-factory.purge");

// 削除から 30 日を過ぎた行を消す間隔。サーバーと DB は1つのプロセスなので、別のジョブは立てない。
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const previous: unknown = Reflect.get(globalThis, DATABASE_SLOT);

function openOrExit(path: string): AppDatabase {
  // db:reset で作り直せる DB だけを使い捨てとみなす。退避するかと、作り直し方を示すかの両方に使う。
  // data/ の外は、本番モードでなくても普段使う DB でありうるので、使い捨てとみなさない。
  const disposable =
    resetRefusalOnDisk(process.env, REPOSITORY_ROOT, path) === undefined;
  try {
    return openDatabase(path, { backup: !disposable });
  } catch (error) {
    // 待ち受けを始める前に終える。壊れた DB や、適用漏れのまま動かさないため。
    console.error(`Failed to open the database at ${path}:`, error);
    // 使い捨ての DB なら、合わなくなったときに作り直し方を示す。黙って消しはしない。
    if (error instanceof MigrationMismatchError && disposable) {
      console.error(
        "The development database does not match the code's migrations. Recreate it with `bun run db:reset`.",
      );
    }
    process.exit(1);
  }
}

// ポートと HMR は同じ判定に従わせる。食い違うと、本番のポートで開発用の挙動が動いてしまう。
const development = process.env.NODE_ENV !== "production";

function resolvePortOrExit(): number {
  try {
    return resolveListenPort(process.env, development);
  } catch (error) {
    if (error instanceof InvalidPortError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

// DB を開く前に決める。ポートが誤りなら、DB に触れずに終える。
const port = resolvePortOrExit();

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
  updateWorkItem: createUpdateWorkItem({ repository, clock: systemClock }),
  deleteWorkItem: createDeleteWorkItem({ repository, clock: systemClock }),
  restoreWorkItem: createRestoreWorkItem({ repository }),
  moveWorkItem: createMoveWorkItem({ repository }),
});
const handleApi = (request: Request) => api.fetch(request);

function serveOrExit() {
  try {
    return serve({
      // ループバックだけで待ち受ける。Bun の既定の 0.0.0.0 だと、LAN に公開されてしまう。
      hostname: "127.0.0.1",

      // 既定の 3000 に落とさない。使用中なら、黙って別のポートに逃げずに止める。
      port,

      maxRequestBodySize: MAX_REQUEST_BODY_BYTES,

      routes: {
        // 未知の API のパスも Hono が JSON の 404 を返す。SPA の HTML に流さない。
        "/api": handleApi,
        "/api/*": handleApi,
        "/*": index,
      },

      development: development && {
        hmr: true,
        console: true,
      },
    });
  } catch (error) {
    if (isAddressInUseError(error)) {
      console.error(
        `Port ${port} is already in use. Stop the process using it, or start with PORT=<free port>.`,
      );
      process.exit(1);
    }
    throw error;
  }
}

const server = serveOrExit();

// 前の掃除の予定を先に止める。閉じた接続に、掃除が走らないようにするため。
const stopPreviousPurge: unknown = Reflect.get(globalThis, PURGE_SLOT);
if (typeof stopPreviousPurge === "function") {
  Reflect.apply(stopPreviousPurge, undefined, []);
}

// ここまでで、ルートは新しい接続を使っている。前の接続は、もう使われない。
if (previous instanceof Database) {
  // close(true) で、ファイルを今すぐ手放す。無印の close() は、実行していない文があると接続を残す。
  // 閉じられなくても、評価し直したサーバーは落とさない。
  try {
    previous.close(true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Failed to close the previous database connection: ${reason}`);
  }
}

const purgeDeletedWorkItems = createPurgeDeletedWorkItems({
  repository,
  clock: systemClock,
});

// 失敗してもサーバーは止めない。次の回にまた試す。
function purge() {
  try {
    const count = purgeDeletedWorkItems();
    if (count > 0) console.log(`Purged ${count} deleted work item(s)`);
  } catch (error) {
    console.error("Failed to purge deleted work items:", error);
  }
}

purge();
const purgeTimer = setInterval(purge, PURGE_INTERVAL_MS);
Reflect.set(globalThis, PURGE_SLOT, () => clearInterval(purgeTimer));

console.log(`🚀 Server running at ${server.url}`);
