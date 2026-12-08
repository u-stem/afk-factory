import { describe, expect, test } from "bun:test";

import { createDraftRepositoryConfig } from "@/server/application/draft-repository-config";
import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type { ConfigDraftFormat } from "@/server/application/ports/config-draft-format";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { createPrepareRepositories } from "@/server/application/prepare-repositories";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRunControl } from "@/server/application/run-control";
import { createRunReadOnly } from "@/server/application/run-read-only";
import type { AgentDraft } from "@/server/domain/config-draft";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

// 案作りの流れを、本物のユースケース(リポジトリの準備の選び方、案作り、読むだけの実行、設定のファイルの記憶)と偽の ports でつなぐ。

const NOW = new Date("2026-12-07T09:00:00.000Z");
const SHA = "a".repeat(40);
const WEB = {
  id: "r1",
  productId: "product-1",
  fullName: "acme/web",
  githubId: "R_1",
};

const TEST_CHECK = {
  name: "test",
  run: "bun test",
  source: { path: "package.json", key: "scripts.test" },
  reason: "tests",
};
const LINT_CHECK = {
  name: "lint",
  run: "bun lint",
  source: { path: "package.json", key: "scripts.lint" },
  reason: "lint",
};

function agentDraft(checks: AgentDraft["checks"]): AgentDraft {
  return {
    setup: [],
    checks,
    prTemplate: null,
    protectedPaths: [],
    excluded: [],
    reviewPoints: [],
    claudeMd: null,
  };
}

// 形の読み方の偽物。検証の並び(`checks`)を持つ値だけを、形に合う案とする。
const FORMAT: ConfigDraftFormat = {
  jsonSchema: '{"type":"object"}',
  parse: (value) =>
    typeof value === "object" &&
    value !== null &&
    "checks" in value &&
    Array.isArray(value.checks)
      ? { ok: true, draft: agentDraft(value.checks) }
      : { ok: false, issues: [{ path: "checks", code: "invalid_type" }] },
};

function completed(draft: AgentDraft): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 0.4,
    resultText: "",
    structuredOutput: draft,
    durationMs: 1200,
    rateLimit: null,
  };
}

// 試みを配列に持つ保存先。状態が `from` のときだけ書き換える。
function memoryPreparations(): PreparationRecords {
  const rows: Preparation[] = [];
  return {
    list: () => [...rows],
    latest: (repository) => latestOf(rows, repository),
    add: (row) => {
      rows.push(row);
    },
    update: (id, from, change) => {
      const index = rows.findIndex((row) => row.id === id);
      const row = rows[index];
      if (row === undefined || row.state !== from) return false;
      rows[index] = { ...row, ...change };
      return true;
    },
  };
}

// 設定のファイルのないリポジトリ(acme/web)を1つ登録した世界を組み立てる。
// エージェントは、起動のたびに `answers` を順に返す。
function setUp(answers: readonly AgentDraft[]) {
  const preparations = memoryPreparations();
  const control = createRunControl();
  const errors: unknown[] = [];
  // 終わった案作りの数と、終わりを待つ続き。案作りが、待ち始める前に終わっても取りこぼさないため、数で見る。
  const settled: { count: number; wake: (() => void) | undefined } = {
    count: 0,
    wake: undefined,
  };
  let nextId = 0;
  const ids = {
    generate: () => {
      nextId += 1;
      return `id-${nextId}`;
    },
  };
  const clock = { now: () => NOW };
  const gitTurn = <T>(task: () => Promise<T>) => task();
  const git = {
    sync: async () => ({ ok: true as const, defaultBranch: "main", sha: SHA }),
    readFile: async () => undefined,
    listPaths: async () => ["package.json"],
    createDetachedWorktree: async () => true,
    removeWorktree: async () => undefined,
    isClean: async () => true,
    headCommit: async () => SHA,
  };
  let runs = 0;
  const runReadOnly = createRunReadOnly({
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    git,
    gitTurn,
    extensions: {
      writeReadOnly: async (runDir) => ({
        dir: `${runDir}/ext`,
        expected: {
          tools: ["Read"],
          mcpServers: [],
          pluginName: null,
          skills: [],
          agents: [],
          permissionMode: "dontAsk",
        },
      }),
    },
    factoryExtensions: {
      instructions: "factory rules",
      skills: [],
      agents: [],
      mcpServers: {},
      allow: [],
      deny: [],
      record: [],
    },
    agent: {
      run: async () => {
        const answer = answers[runs] ?? agentDraft([]);
        runs += 1;
        return completed(answer);
      },
    },
    ids,
    folders: {
      path: (id) => `/data/read-only/${id}`,
      remove: async () => undefined,
    },
    onError: (_message, error) => {
      errors.push(error);
    },
  });
  const configs = createRepositoryConfigs({
    git,
    parseRepoConfig: (text) =>
      text === undefined
        ? { kind: "missing" }
        : { kind: "invalid", issues: { items: [], omitted: 0 } },
    clock,
    onError: (error) => {
      errors.push(error);
    },
  });
  const prepare = createPrepareRepositories({
    products: { listRegisteredRepositories: () => [WEB] },
    preparations,
    configs,
    ciRecords: { find: () => undefined },
    draft: createDraftRepositoryConfig({
      checkPushTarget: async () => ({
        kind: "confirmed",
        target: { fullName: "acme/web", githubId: "R_1", productIds: [null] },
      }),
      runReadOnly,
      format: FORMAT,
      preparations,
      git,
      gitTurn,
      status: { recordRateLimit: () => undefined, lastRateLimit: () => null },
      control,
      clock,
      ids,
    }),
    // この流れは、確かめの順番待ちを作らない。
    verify: async () => undefined,
    clock,
    ids,
    onSettled: () => {
      settled.count += 1;
      settled.wake?.();
    },
    onError: (error) => {
      errors.push(error);
    },
  });

  // 着手の確かめの1回と同じく、設定のファイルを確かめてから案作りを選び、始めた案作りが終わるまで待つ。
  async function round(autoRun: boolean): Promise<string | undefined> {
    const before = settled.count;
    const configRound = configs.beginRound();
    await prepare.checkConfigs(configRound);
    const started = await prepare.startDraft(configRound, autoRun);
    if (started !== undefined && settled.count === before) {
      await new Promise<void>((resolve) => {
        settled.wake = resolve;
      });
    }
    return started;
  }

  // 人の「作り直す」と同じく、見せた案をやめたにして、人のきっかけの順番待ちを足す。
  function redraft(): void {
    const latest = preparations.list().at(-1);
    if (latest?.state === "awaiting_approval") {
      preparations.update(latest.id, "awaiting_approval", {
        state: "dismissed",
        finishedAt: NOW,
        updatedAt: NOW,
      });
    }
    preparations.add(
      newAttempt({
        id: "redraft",
        repository: WEB,
        trigger: "human",
        baseSha: null,
        now: NOW,
      }),
    );
  }

  return { round, redraft, preparations, control, errors };
}

describe("drafting a config with a fake agent", () => {
  test("puts a draft up for approval for a repository without a config", async () => {
    const { round, preparations } = setUp([agentDraft([TEST_CHECK])]);

    await round(true);

    expect(
      preparations.list().map((row) => [row.trigger, row.state, row.version]),
    ).toEqual([["auto", "awaiting_approval", 1]]);
  });

  test("frees the slot when the draft is done", async () => {
    const { round, control } = setUp([agentDraft([TEST_CHECK])]);

    await round(true);

    expect(control.hasActive()).toBe(false);
  });

  test("drafts again on a human redraft while auto-run is off", async () => {
    const { round, redraft, preparations } = setUp([
      agentDraft([TEST_CHECK]),
      agentDraft([TEST_CHECK]),
    ]);
    await round(true);
    redraft();

    await round(false);

    expect(
      preparations.list().map((row) => [row.trigger, row.state, row.version]),
    ).toEqual([
      ["auto", "dismissed", 1],
      ["human", "awaiting_approval", 1],
    ]);
  });

  test("lists the checks that the redraft dropped", async () => {
    const { round, redraft, preparations } = setUp([
      agentDraft([TEST_CHECK, LINT_CHECK]),
      agentDraft([TEST_CHECK]),
    ]);
    await round(true);
    redraft();

    await round(false);

    expect(preparations.list().at(-1)?.draft?.removedChecks).toEqual(["lint"]);
  });

  test("does not draft again by itself after the draft is up for approval", async () => {
    const { round } = setUp([agentDraft([TEST_CHECK])]);
    await round(true);

    expect(await round(true)).toBeUndefined();
  });

  test("reports no errors along the way", async () => {
    const { round, redraft, errors } = setUp([
      agentDraft([TEST_CHECK]),
      agentDraft([TEST_CHECK]),
    ]);
    await round(true);
    redraft();

    await round(false);

    expect(errors).toEqual([]);
  });
});
