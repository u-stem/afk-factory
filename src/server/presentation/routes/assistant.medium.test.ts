import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";
import { Hono } from "hono";
import { z } from "zod";

import { createAnswerQuestion } from "@/server/application/answer-question";
import { createAssistantSessions } from "@/server/application/assistant-sessions";
import type { AssistantWorkItem } from "@/server/application/assistant-status";
import { IDLE_FACTORY } from "@/server/application/idle-factory.test-support";
import { createUseAssistantTools } from "@/server/application/use-assistant-tools";
import { ASSISTANT_MCP_PATH } from "@/server/domain/assistant-tools";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { createAssistantRunner } from "@/server/infrastructure/agent/assistant-runner";
import { createDocumentLibrary } from "@/server/infrastructure/document-library";
import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { createScratchSpaces } from "@/server/infrastructure/scratch-spaces";
import { createAssistantMcp } from "@/server/presentation/assistant-mcp";
import { assistantRoutes } from "@/server/presentation/routes/assistant";

// 質問の入口、起動、使い捨ての場所、道具の入口を、本物どうしでつなぐ。claude だけは偽物で、本物のサーバーに、本物と同じ接続の値で道具を呼ぶ。

const NOW = new Date("2026-12-23T09:00:00.000Z");
const DOCS = join(import.meta.dir, "..", "..", "..", "..", "docs");
const WAIT_MS = 10_000;

const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  permissionMode: "dontAsk",
  tools: [
    "mcp__afk-assistant__search_docs",
    "mcp__afk-assistant__read_doc",
    "mcp__afk-assistant__read_work_item",
  ],
  mcp_servers: [{ name: "afk-assistant" }],
  plugins: [],
  skills: [],
  agents: [],
};

const TEXT = {
  type: "stream_event",
  event: {
    type: "content_block_delta",
    delta: { type: "text_delta", text: "はい\nSOURCES: guide/setup.md" },
  },
};

const RESULT = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "",
  total_cost_usd: 0.02,
  session_id: "session-1",
};

const ITEM: AssistantWorkItem = {
  number: 9,
  title: "検索",
  kind: "feature",
  status: "todo",
  description: "",
  startBlocker: null,
  effectiveRepository: null,
  pullRequestConflicting: false,
  factoryWait: null,
  findingFixWait: null,
  continuationWait: null,
  inputRequest: null,
};

let folder: string;
let server: ReturnType<typeof serve> | undefined;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "assistant-route-"));
});

afterEach(async () => {
  await server?.stop(true);
  server = undefined;
  rmSync(folder, { recursive: true, force: true });
});

function serve(command: string) {
  const ids = { generate: () => crypto.randomUUID() };
  const library = createDocumentLibrary(DOCS);
  const sessions = createAssistantSessions({
    nextToken: () => crypto.randomUUID(),
    callLimit: 10,
  });
  const items = {
    findIdByNumber: (number: number) => (number === 9 ? "item-9" : undefined),
    getWorkItem: () => ITEM,
    listRuns: () => [],
  };
  const answerQuestion = createAnswerQuestion({
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
      recordRateLimit: () => {},
    },
    codexLogin: { check: async () => "logged_in" },
    runs: { listPaused: () => [] },
    workItems: { findById: () => undefined },
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    clock: { now: () => NOW },
    hold: { active: () => false },
    inFlight: { begin: () => () => {} },
    agent: createAssistantRunner({
      command,
      loginDir: join(folder, "login"),
      emptyGhConfig: join(folder, "gh"),
      runsDir: join(folder, "runs"),
      env: { PATH: "/usr/bin:/bin", HOME: folder },
      clock: { now: () => NOW },
      registry: createProcessRegistry(),
      mcpUrl: () => `${running.url.origin}${ASSISTANT_MCP_PATH}`,
    }),
    scratch: createScratchSpaces({ dir: join(folder, "scratch"), ids }),
    sessions,
    library,
    getFactory: async () => IDLE_FACTORY,
    listWorkItems: () => ({
      items: [],
      doneCount: 0,
      doneCountByProduct: new Map(),
    }),
    items,
    ids,
    log: () => {},
    logError: () => {},
  });
  const app = new Hono().route(
    "/",
    assistantRoutes({ answerQuestion }, undefined),
  );
  const mcp = createAssistantMcp(
    createUseAssistantTools({
      sessions,
      library,
      workItems: items,
      nextNonce: ids.generate,
    }),
  );
  const running = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      [ASSISTANT_MCP_PATH]: (request: Request) => mcp.fetch(request),
      "/*": (request: Request) => app.fetch(request),
    },
  });
  server = running;
  return running;
}

// `echo` は、JSON の中の `\\n` を改行に変えるシェルがあるので使わない。
function line(event: unknown): string {
  return `printf '%s\\n' '${JSON.stringify(event)}'`;
}

// 本物と同じく、作業のフォルダの設定から接続の値を読んで、道具を1回呼ぶ偽の claude を置く。呼んだ答えは `tool` に、設定は `mcp.json` に残す。
function fakeClaude(after: string): string {
  const call = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "read_work_item", arguments: { number: 9 } },
  };
  const command = join(folder, "claude");
  placeFakeCommand(
    command,
    [
      `echo $$ > "${folder}/pid"`,
      `/bin/cp mcp.json "${folder}/mcp.json"`,
      `token=$(/usr/bin/sed -n 's/.*Bearer \\([^"]*\\)".*/\\1/p' mcp.json)`,
      `url=$(/usr/bin/sed -n 's/.*"url":"\\([^"]*\\)".*/\\1/p' mcp.json)`,
      line(INIT),
      `/usr/bin/curl -s -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '${JSON.stringify(call)}' "$url" > "${folder}/tool"`,
      line(TEXT),
      after,
    ].join("\n"),
  );
  return command;
}

const FINISH = line(RESULT);

function ask(origin: string, signal?: AbortSignal): Promise<Response> {
  return fetch(`${origin}/assistant/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversation: "0196f0a0-0000-7000-8000-000000000001",
      question: "今どう？",
      view: { path: "/" },
      turns: [],
    }),
    ...(signal === undefined ? {} : { signal }),
  });
}

function scratchFolders(): string[] {
  return readdirSync(join(folder, "scratch"));
}

async function until(done: () => boolean): Promise<boolean> {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!done() && Date.now() < giveUpAt) await Bun.sleep(10);
  return done();
}

function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

const connection = z.object({
  mcpServers: z.object({
    "afk-assistant": z.object({
      url: z.string(),
      headers: z.object({ Authorization: z.string() }),
    }),
  }),
});

describe("a question to the assembled assistant", () => {
  test("is answered as a stream with the sources that exist", async () => {
    const { url } = serve(fakeClaude(FINISH));

    expect(await (await ask(url.origin)).text()).toBe(
      [
        '{"type":"text","text":"はい"}',
        '{"type":"done","sources":[{"type":"doc","page":"setup","heading":null}]}',
        "",
      ].join("\n"),
    );
  });

  test("lets the agent call a tool with the value it was given", async () => {
    const { url } = serve(fakeClaude(FINISH));
    await (await ask(url.origin)).text();

    expect(readFileSync(join(folder, "tool"), "utf8")).toContain(
      "AFK-9「検索」",
    );
  });

  test("shuts the tools when it is over", async () => {
    const { url } = serve(fakeClaude(FINISH));
    await (await ask(url.origin)).text();
    const { mcpServers } = connection.parse(
      JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8")),
    );
    const { url: mcpUrl, headers } = mcpServers["afk-assistant"];
    const response = await fetch(mcpUrl, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(401);
  });

  test("leaves no folder", async () => {
    const { url } = serve(fakeClaude(FINISH));
    await (await ask(url.origin)).text();

    expect(scratchFolders()).toEqual([]);
  });

  test("stops the agent and leaves no folder when the reader leaves", async () => {
    const { url } = serve(fakeClaude("/bin/sleep 60"));
    const abort = new AbortController();
    const response = await ask(url.origin, abort.signal);
    await response.body?.getReader().read();
    const pid = await waitForPid(join(folder, "pid"));
    abort.abort();

    expect(
      await until(() => isGone(pid) && scratchFolders().length === 0),
    ).toBe(true);
  });
});
