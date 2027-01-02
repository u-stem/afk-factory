import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createCheckWorkItemReadiness } from "@/server/application/check-work-item-readiness";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import {
  createExtensionStore,
  FACTORY_STAGE,
} from "@/server/infrastructure/agent/extension-files";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { createScratchSpaces } from "@/server/infrastructure/scratch-spaces";

// 登録の前の確かめを、本物の拡張の書き込みと、本物の使い捨ての場所と、本物のエージェントの起動(偽の claude)でつなぐ。
// 偽の claude は、本物の `system/init` と同じ項目名の出力を返す。起動の引数と、起動のときに書いてあった拡張も、後で確かめる。

const NOW = new Date("2026-12-11T09:00:00.000Z");

// 道具も MCP サーバーも skill もない、本体だけの起動。`--json-schema` を渡すと、`StructuredOutput` の道具が足される。
const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  permissionMode: "bypassPermissions",
  tools: ["StructuredOutput"],
  mcp_servers: [],
  plugins: [{ name: "afk", path: "/ext/plugin" }],
  skills: [],
  agents: [],
};

const RESULT = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Done.",
  total_cost_usd: 0.04,
  session_id: "session-1",
  structured_output: { missing: [{ text: "完了の条件を書いてください" }] },
};

let folder: string;
let scratch: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "readiness-launch-"));
  scratch = join(folder, "scratch");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 起動のとき(終わる前)に、引数と、作業フォルダ、拡張のフォルダの中身を書き残す偽の claude。
function fakeClaude(events: readonly unknown[]): string {
  const stream = events.map((event) => JSON.stringify(event)).join("\n");
  writeFileSync(join(folder, "stream"), `${stream}\n`);
  const path = join(folder, "claude");
  placeFakeCommand(
    path,
    [
      `printf '%s\\0' "$@" > "${folder}/args"`,
      `pwd > "${folder}/cwd"`,
      `/bin/ls "$PWD" > "${folder}/cwd-files"`,
      `/bin/cat "${folder}/stream"`,
    ].join("\n"),
  );
  return path;
}

function readiness(command: string) {
  const products = { findById: () => undefined };
  const ids = { generate: () => crypto.randomUUID() };
  return createCheckWorkItemReadiness({
    assembler: createWorkItemAssembler({
      products,
      clock: { now: () => NOW },
      idGenerator: ids,
    }),
    products,
    codexLogin: { check: async () => "logged_in" as const },
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
      recordRateLimit: () => {},
    },
    runs: { listPaused: () => [] },
    workItems: { findById: () => undefined },
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    hold: { active: () => false },
    inFlight: { begin: () => () => {} },
    clock: { now: () => NOW },
    agent: createClaudeRunner({
      command,
      loginDir: join(folder, "login"),
      emptyGhConfig: join(folder, "gh-empty"),
      runsDir: join(folder, "runs"),
      log: () => {},
      env: { PATH: "/usr/bin:/bin", HOME: folder },
      clock: { now: () => NOW },
    }),
    extensions: createExtensionStore(),
    scratch: createScratchSpaces({ dir: scratch, ids }),
    factoryStage: FACTORY_STAGE,
    format: READINESS_FORMAT,
    ids,
    log: () => {},
    logError: () => {},
  });
}

const INPUT = {
  title: "検索を速くする",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
};

function run(command: string, input = INPUT) {
  return readiness(command)(input, new AbortController().signal);
}

function writtenArgs(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

function argAfter(flag: string): string | undefined {
  return writtenArgs()[writtenArgs().indexOf(flag) + 1];
}

describe("the readiness check through the real launch", () => {
  test("lists what the agent found when the init matches the extension that was written", async () => {
    const result = await run(fakeClaude([INIT, RESULT]));

    expect(result).toEqual({
      ok: true,
      value: {
        items: [
          { kind: "product", blocker: "no_product" },
          { kind: "description", text: "完了の条件を書いてください" },
        ],
        agent: "judged",
      },
    });
  });

  test("stops with failed when the init lists a tool that the factory did not give", async () => {
    const result = await run(
      fakeClaude([{ ...INIT, tools: ["StructuredOutput", "Bash"] }, RESULT]),
    );

    expect(result).toMatchObject({ value: { agent: "failed", items: [{}] } });
  });

  test("gives no tool and no MCP configuration", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect([
      argAfter("--tools"),
      writtenArgs().includes("--mcp-config"),
    ]).toEqual(["", false]);
  });

  test("uses the settings without hooks that the store wrote", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(argAfter("--settings")).toMatch(/\/ext\/settings\.no-hooks\.json$/);
  });

  test("limits the budget and asks for the readiness format", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect([argAfter("--max-budget-usd"), argAfter("--json-schema")]).toEqual([
      "0.5",
      READINESS_FORMAT.jsonSchema,
    ]);
  });

  test("keeps no record of the session on disk", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(writtenArgs()).toContain("--no-session-persistence");
  });

  test("starts a new session", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(writtenArgs()).not.toContain("--resume");
  });

  test("works in a folder under the scratch root", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(readFileSync(join(folder, "cwd"), "utf8")).toContain("/scratch/");
  });

  test("holds only the extension in the folder", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(readFileSync(join(folder, "cwd-files"), "utf8").trim()).toBe("ext");
  });

  test("removes the scratch folder after the answer", async () => {
    await run(fakeClaude([INIT, RESULT]));

    expect(existsSync(scratch) ? readdirSync(scratch) : []).toEqual([]);
  });

  test("removes the scratch folder when the agent could not start", async () => {
    await run(join(folder, "no-such-claude"));

    expect(existsSync(scratch) ? readdirSync(scratch) : []).toEqual([]);
  });

  test("answers failed when the agent could not start", async () => {
    expect(await run(join(folder, "no-such-claude"))).toMatchObject({
      value: { agent: "failed" },
    });
  });
});
