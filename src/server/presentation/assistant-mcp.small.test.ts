import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";

import { z } from "zod";

import { NameOnly } from "@/server/application/loggable-error";
import type { UseAssistantTools } from "@/server/application/use-assistant-tools";
import { ASSISTANT_TOOLS } from "@/server/domain/assistant-tools";
import { createAssistantMcp } from "@/server/presentation/assistant-mcp";

const TOKEN = "question-1";

function toolsOf(
  overrides: Partial<UseAssistantTools> = {},
): UseAssistantTools {
  return {
    isOpen: (token) => token === TOKEN,
    searchDocs: async () => ({ ok: true, value: [] }),
    readDoc: async () => ({ ok: false, failure: "not_found" }),
    readWorkItem: (_token, number) => ({ ok: true, value: `item ${number}` }),
    ...overrides,
  };
}

const HEADERS = {
  Host: "127.0.0.1:23500",
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
  Authorization: `Bearer ${TOKEN}`,
};

async function rpc(
  method: string,
  params: Record<string, unknown> = {},
  tools: UseAssistantTools = toolsOf(),
  headers: Readonly<Record<string, string>> = HEADERS,
): Promise<Response> {
  return createAssistantMcp(tools, { version: "1.2.3" }).request(
    "/assistant-mcp",
    {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
  );
}

const rpcResult = z.object({ result: z.unknown() });

const toolResult = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  isError: z.boolean().optional(),
});

async function callTool(
  name: string,
  args: Record<string, unknown>,
  tools?: UseAssistantTools,
) {
  const response = await rpc("tools/call", { name, arguments: args }, tools);
  const { result } = rpcResult.parse(await response.json());
  const { content, isError } = toolResult.parse(result);
  return { text: content[0]?.text, isError: isError ?? false };
}

const toolList = z.object({
  result: z.object({
    tools: z.array(
      z.object({
        name: z.string(),
        annotations: z.object({
          readOnlyHint: z.boolean(),
          openWorldHint: z.boolean(),
        }),
        inputSchema: z.object({
          properties: z.record(z.string(), z.unknown()),
        }),
      }),
    ),
  }),
});

async function listedTools() {
  const response = await rpc("tools/list");
  return toolList.parse(await response.json()).result.tools;
}

let logged: Mock<typeof console.error>;

beforeEach(() => {
  logged = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  logged.mockRestore();
});

describe("the tools of the assistant entry", () => {
  test("are exactly the three reading tools", async () => {
    expect((await listedTools()).map(({ name }) => name).toSorted()).toEqual(
      [...ASSISTANT_TOOLS].toSorted(),
    );
  });

  test("only read, and only inside the factory", async () => {
    expect((await listedTools()).map(({ annotations }) => annotations)).toEqual(
      ASSISTANT_TOOLS.map(() => ({ readOnlyHint: true, openWorldHint: false })),
    );
  });

  test("take only words, the id of a section and the number of an item", async () => {
    expect(
      (await listedTools()).map(({ inputSchema }) =>
        Object.keys(inputSchema.properties),
      ),
    ).toEqual([["query"], ["id"], ["number"]]);
  });

  test("return what the use case found as JSON", async () => {
    const hits = [{ id: "a", heading: "b", excerpt: "c" }];
    const tools = toolsOf({
      searchDocs: async () => ({ ok: true, value: hits }),
    });

    expect(await callTool("search_docs", { query: "通知" }, tools)).toEqual({
      text: JSON.stringify(hits),
      isError: false,
    });
  });

  test("return a text of the use case as it is", async () => {
    expect(await callTool("read_work_item", { number: 9 })).toEqual({
      text: "item 9",
      isError: false,
    });
  });

  test("tell the agent what it can do after a failure", async () => {
    expect(await callTool("read_doc", { id: "../package.json" })).toEqual({
      text: expect.stringContaining('"error":"not_found"'),
      isError: true,
    });
  });

  test("refuse a number that is not one", async () => {
    expect(
      (await callTool("read_work_item", { number: "9; ls" })).isError,
    ).toBe(true);
  });
});

describe("an unexpected error", () => {
  const failing = toolsOf({
    readWorkItem: () => {
      throw new TypeError("the text of the user");
    },
  });

  test("does not reach the agent", async () => {
    expect(await callTool("read_work_item", { number: 9 }, failing)).toEqual({
      text: "Internal error",
      isError: true,
    });
  });

  test("is logged without its text", async () => {
    await callTool("read_work_item", { number: 9 }, failing);

    expect(logged.mock.calls).toEqual([
      ["Unexpected error in the assistant MCP entry:", "TypeError"],
    ]);
  });

  test("is handed to the log that is given, inside and outside a tool", async () => {
    const errors: unknown[][] = [];
    const boom = new Error("broken");
    const request = (tools: UseAssistantTools) =>
      createAssistantMcp(tools, {
        version: "1.2.3",
        logError: (...args) => errors.push(args),
      }).request("/assistant-mcp", {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "read_work_item", arguments: { number: 9 } },
        }),
      });
    const broken = () => {
      throw boom;
    };

    await request(toolsOf({ readWorkItem: broken }));
    await request(toolsOf({ isOpen: broken }));

    const written = [
      "Unexpected error in the assistant MCP entry:",
      new NameOnly(boom),
    ];
    expect([errors, logged.mock.calls]).toEqual([[written, written], []]);
  });

  test("outside a tool becomes a 500", async () => {
    const tools = toolsOf({
      isOpen: () => {
        throw new Error("broken");
      },
    });

    expect((await rpc("tools/list", {}, tools)).status).toBe(500);
  });
});

describe("the requests that the assistant entry takes", () => {
  test.each([
    ["no session", undefined],
    ["the session of another question", "Bearer question-0"],
  ])("refuses a request with %s", async (_case, authorization) => {
    const { Authorization: _dropped, ...rest } = HEADERS;
    const headers =
      authorization === undefined
        ? rest
        : { ...rest, Authorization: authorization };

    expect((await rpc("tools/list", {}, toolsOf(), headers)).status).toBe(401);
  });

  test("refuses a request from another host", async () => {
    const headers = { ...HEADERS, Host: "evil.example" };

    expect((await rpc("tools/list", {}, toolsOf(), headers)).status).toBe(403);
  });

  test("refuses other methods", async () => {
    const response = await createAssistantMcp(toolsOf()).request(
      "/assistant-mcp",
      { headers: HEADERS },
    );

    expect(response.status).toBe(405);
  });
});
