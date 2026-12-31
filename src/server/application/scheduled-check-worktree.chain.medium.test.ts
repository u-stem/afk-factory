import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { workTreePath } from "@/server/application/run-paths";
import { createRunScheduledChecks } from "@/server/application/run-scheduled-checks";
import { NO_CONFINEMENT } from "@/server/infrastructure/confinement/confinement.test-support";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import {
  branchExists,
  commitToOrigin,
  folder,
  FULL_NAME,
  gitOk,
  testGitEnv,
  useScratch,
  workspace,
} from "@/server/infrastructure/git/git-workspace.test-support";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";
import { createRunFolders } from "@/server/infrastructure/run-folders";
import { createScheduledCommandRunner } from "@/server/infrastructure/scheduled-command-runner";

useScratch();

const NOW = new Date("2026-12-02T09:00:00.000Z");
const FIRST = "00000000-0000-7000-8000-000000000001";
const SECOND = "00000000-0000-7000-8000-000000000002";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 前の回が作ったファイルが残っていれば、数が増える。`failing` があれば、失敗する。
const COMMAND = `ls | tr '\\n' ' ' >> "$SEEN"; cat version >> "$SEEN"; touch left-over; test ! -e failing`;

function originFiles(version: string): Record<string, string> {
  return {
    version: `${version}\n`,
    ".afktory/config.json": JSON.stringify({
      setup: ["touch made-by-setup"],
      checks: [{ name: "test", run: "true" }],
      scheduledChecks: [{ name: "audit", run: COMMAND, prompt: "Fix it" }],
    }),
  };
}

// 流し方を1つ保存し、本物の git とコマンドで流すユースケースを作る。`ids` は、始める回に順に付ける ID。
function setUp(ids: string[]) {
  const options = { clock: { now: () => NOW }, entry: "api" } as const;
  const products = createSqliteProductRepository(db, options);
  products.add({ id: "p1", name: "store", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: FULL_NAME,
    githubId: "R_1",
    createdAt: NOW,
  });
  createSqliteScheduledCheckStore(db, options).save({
    id: "c1",
    productId: "p1",
    repositoryId: "r1",
    name: "audit",
    enabled: true,
    approvedCommand: COMMAND,
    schedule: { cadence: "daily", minuteOfDay: 0 },
    passGhLogin: false,
    nextDueAt: null,
  });
  const rounds = createSqliteScheduledCheckRoundStore(db);
  const git = workspace();
  const runs = join(folder, "runs");
  const seen = join(folder, "seen");
  const throws = (error: unknown) => {
    throw error;
  };
  const run = createRunScheduledChecks({
    products,
    rounds,
    problems: createSqliteScheduledCheckProblemStore(db),
    checkRepository: async (_productId, fullName) => ({
      kind: "allowed",
      fullName,
      githubId: "R_1",
    }),
    configs: createRepositoryConfigs({
      git,
      parseRepoConfig,
      clock: options.clock,
      onError: throws,
    }),
    blocks: { clearConfig: () => {} },
    gitTurn: (task) => task(),
    git,
    folders: createRunFolders({ runsDir: runs }),
    dirs: { runs },
    openConfinement: async () => ({ ok: false, detail: "not used" }),
    commands: createScheduledCommandRunner({
      env: { ...testGitEnv(), SEEN: seen },
      ghLogin: {},
      lendGhLogin: (use) => use(undefined),
      confinement: NO_CONFINEMENT,
    }),
    connectivity: { reachable: async () => true },
    leaks: { scanText: async () => ({ kind: "clean" }) },
    sleepWatch: { start: () => ({ slept: () => false, stop: () => {} }) },
    hold: { active: () => false },
    calendar: {
      dateOf: () => ({ year: 2026, month: 12, day: 2, weekday: 3 }),
      instantOf: ({ year, month, day }) =>
        new Date(Date.UTC(year, month - 1, day)),
    },
    clock: options.clock,
    ids: { generate: () => ids.shift() ?? Bun.randomUUIDv7() },
    onItemAdded: () => {},
    log: () => {},
    onError: throws,
  });
  const round = async () => {
    await run(new AbortController().signal);
    return rounds.listProgress("p1").get("c1")?.last?.outcome;
  };
  return { rounds, git, runs, seen, round };
}

test("every round runs in a clean folder of the newest commit, and leaves neither the folder nor the branch", async () => {
  commitToOrigin(originFiles("one"));
  const { rounds, runs, seen, round } = setUp([FIRST, SECOND]);
  const once = () => {
    rounds.request("c1", NOW);
    return round();
  };

  expect(await once()).toBe("passed");
  commitToOrigin(originFiles("two"));
  expect(await once()).toBe("passed");

  expect(readFileSync(seen, "utf8")).toBe(
    "made-by-setup version one\nmade-by-setup version two\n",
  );
  for (const id of [FIRST, SECOND]) {
    expect(existsSync(join(runs, id))).toBe(false);
    expect(branchExists(`afk-check/${id}`)).toBe(false);
  }
});

test("a command that fails runs once more in a folder that was made anew", async () => {
  commitToOrigin({ ...originFiles("one"), failing: "" });
  const { rounds, runs, seen, round } = setUp([FIRST]);
  rounds.request("c1", NOW);

  expect(await round()).toBe("item_added");

  expect(readFileSync(seen, "utf8")).toBe(
    "failing made-by-setup version one\n".repeat(2),
  );
  expect(existsSync(join(runs, FIRST))).toBe(false);
  expect(branchExists(`afk-check/${FIRST}`)).toBe(false);
  expect(rounds.listAttempts()).toEqual([]);
});

// `git worktree add` の途中でサーバーごと止められると、`initializing` のロックが残る。
test("a round that left its folder locked is cleaned up, and the check runs again", async () => {
  const sha = commitToOrigin(originFiles("one"));
  const { rounds, git, runs, seen, round } = setUp([SECOND]);
  rounds.begin("c1", { id: FIRST, at: NOW, nextDueAt: NOW });
  await git.sync(FULL_NAME);
  const left = workTreePath({ runs }, FIRST);
  await git.createWorktree(FULL_NAME, left, `afk-check/${FIRST}`, sha);
  gitOk(["worktree", "lock", "--reason", "initializing", left], left);

  expect(await round()).toBe("passed");

  expect(readFileSync(seen, "utf8")).toBe("made-by-setup version one\n");
  expect(existsSync(join(runs, FIRST))).toBe(false);
  expect(branchExists(`afk-check/${FIRST}`)).toBe(false);
  expect(rounds.listAttempts()).toEqual([]);
});
