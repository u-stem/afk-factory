/**
 * 実行が使う VM の見本。
 *
 * 控えは見本の DB に、VM の一覧、中の様子、ディスクの量は、偽の `sbx` の置き場に書く。本物の `sbx` は動かさないので、VM は1台もない。
 * 2つは別のプロセスで書くので、VM の名前は、見本の実行の鍵から決める。
 */

import { join } from "node:path";

import { sandboxNameOf } from "@/server/domain/run-place";
import { createSqliteRunSandboxRecords } from "@/server/infrastructure/db/sqlite-run-sandbox-records";

import { type ShowcaseContext, stableId } from "./context";

/** VM を持つ、作業のフォルダを持つ実行の鍵。`running` の VM は動いていて、`stopped` の VM は止めてある。 */
const OWNER_RUN_KEYS = {
  running: "ci-fixing-1",
  stopped: "awaiting-input-1",
} as const;

// Docker の API が答える形で書く。サーバーが読む欄だけを持つ。
const containers = [
  {
    Id: "db",
    Names: ["/worktree-db-1"],
    State: "running",
    Status: "Up 4 minutes (healthy)",
    Labels: { "com.docker.compose.service": "db" },
    Health: { Status: "healthy" },
  },
  {
    Id: "search",
    Names: ["/worktree-search-1"],
    State: "running",
    Status: "Up 4 minutes (unhealthy)",
    Labels: { "com.docker.compose.service": "search" },
    Health: { Status: "unhealthy" },
  },
  {
    Id: "migrate",
    Names: ["/worktree-migrate-1"],
    State: "exited",
    Status: "Exited (0) 4 minutes ago",
    Labels: { "com.docker.compose.service": "migrate" },
  },
];
const memoryOf = (id: string, usage: number) => ({
  id,
  memory_stats: { usage },
});
const USAGE = [
  "MemTotal:        8388608 kB",
  "MemAvailable:    5242880 kB",
  ...[
    containers,
    memoryOf("db", 412_000_000),
    memoryOf("search", 1_260_000_000),
  ].map((answer) => JSON.stringify(answer)),
  "",
].join("\n");

// 見本のひな形と、VM の1台が使うディスク(バイト)。
const TEMPLATE_BYTES = 2_700_000_000;
const VM_BYTES = 1_900_000_000;

/**
 * 見本の実行に、VM の控えと、VM の中で動いた記録を付ける。
 *
 * @param context 見本を書くための道具。VM を持つ実行を、先に足してあること。
 */
export function seedSandboxes(context: ShowcaseContext): void {
  const records = createSqliteRunSandboxRecords(context.db, {
    now: () => context.now,
  });
  for (const runKey of Object.values(OWNER_RUN_KEYS)) {
    records.add(context.runId(runKey), { at: context.now, sharedBy: 1 });
    records.markPrepared(context.runId(runKey));
    context.runs.update(context.runId(runKey), { placeKind: "sandbox" });
  }
}

/**
 * VM の一覧、中の様子、ディスクの量を、偽の `sbx` の置き場に書く。
 *
 * @param sbxState 偽の `sbx` の置き場。
 */
export async function writeSandboxes(sbxState: string): Promise<void> {
  const listed = Object.entries(OWNER_RUN_KEYS).map(([status, runKey]) => ({
    name: sandboxNameOf(stableId("run", runKey)),
    status,
    cpus: 6,
    memory_mib: 8192,
    created_at: "2026-12-30T00:00:00Z",
    mounts: [],
  }));
  await Bun.write(join(sbxState, "ls.json"), JSON.stringify(listed));
  const df = {
    summaries: [{ size: TEMPLATE_BYTES }, { size: listed.length * VM_BYTES }],
    containers: listed.map(({ name }) => ({ name, size: VM_BYTES })),
    volumes: [],
  };
  await Bun.write(join(sbxState, "df.json"), JSON.stringify(df));
  await Bun.write(join(sbxState, "usage"), USAGE);
}
