import { describe, expect, test } from "bun:test";

import {
  MCP_READ_ONLY_FILE,
  SETTINGS_DENY_TOOLS_FILE,
  SETTINGS_FILE,
  SETTINGS_NO_HOOKS_FILE,
} from "@/server/domain/extension";
import { SETTINGS_READ_GUARD_FILE } from "@/server/domain/read-guard";
import { claudeArgs } from "@/server/infrastructure/agent/claude-runner";

import { agentRequest } from "./agent-request-fixtures";
import {
  BOOLEAN_FLAGS,
  parseClaudeArgs,
  VALUE_FLAGS,
  VARIADIC_FLAGS,
} from "./fake-claude";

// 偽の claude の引数の読みが、本物の起動引数(`claudeArgs`)に追いついているかを確かめる。
// 本物が引数を足すと、偽の claude は知らない引数として断る。サーバーを流さなくても、ここで落ちる。

const EXPECTED = agentRequest().expected;

// 本物が引数を変える起動の形。引数ごとに、その引数を渡す形がある。
const VARIANTS = [
  ["a work launch", {}, {}],
  ["a launch without tools", { expected: { ...EXPECTED, tools: [] } }, {}],
  [
    "a launch without rules that deny tools",
    { expected: { ...EXPECTED, disallowedTools: [] } },
    {},
  ],
  [
    "a read-only launch with a server",
    {
      readOnly: true,
      expected: { ...EXPECTED, mcpServers: ["afk-github"] },
    },
    { mcpConfig: `/ext/${MCP_READ_ONLY_FILE}` },
  ],
  [
    "a read-only launch without a server",
    { readOnly: true, expected: { ...EXPECTED, tools: ["Read"] } },
    { mcpConfig: null, tools: ["Read"] },
  ],
  [
    "a launch with a model",
    { model: "haiku", effort: "high" },
    { model: "haiku" },
  ],
  [
    "a launch that resumes",
    { resumeSessionId: "session-1" },
    { resume: "session-1" },
  ],
  ["a launch that keeps no session", { persistSession: false }, {}],
  [
    "a launch that denies the tool calls",
    { denyToolCalls: true },
    { settings: `/ext/${SETTINGS_DENY_TOOLS_FILE}` },
  ],
  [
    "a read-only launch that has the tools of the work",
    { readOnly: true, sharesWorkTools: true },
    { settings: `/ext/${SETTINGS_READ_GUARD_FILE}` },
  ],
  [
    "a launch that asks for a shape",
    { jsonSchema: '{"type":"object"}' },
    { jsonSchema: '{"type":"object"}' },
  ],
  [
    "a launch with everything",
    {
      model: "opus",
      effort: "xhigh",
      resumeSessionId: "session-2",
      persistSession: false,
      jsonSchema: "{}",
    },
    { model: "opus", resume: "session-2", jsonSchema: "{}" },
  ],
] as const;

// 引数の並びから、引数の名前だけを取り出す。値には、`-` で始まるものがない。
function flagsOf(args: readonly string[]): string[] {
  const end = args.indexOf("--");
  return args.slice(0, end).filter((arg) => arg.startsWith("-"));
}

describe("the arguments that the real runner passes, read by the fake claude", () => {
  test.each(VARIANTS)(
    "reads %s as the real runner meant it",
    (_case, overrides, wanted) => {
      const request = agentRequest(overrides);
      const call = parseClaudeArgs(claudeArgs("claude", request).slice(1));

      expect(call).toMatchObject({
        kind: "print",
        prompt: request.prompt,
        permissionMode: request.expected.permissionMode,
        tools: request.expected.tools,
        ...wanted,
      });
    },
  );

  test("passes the settings file that cuts the hooks when it has no tools", () => {
    const args = claudeArgs(
      "claude",
      agentRequest({ expected: { ...EXPECTED, tools: [] } }),
    );

    expect(args).toContain(`/ext/${SETTINGS_NO_HOOKS_FILE}`);
  });

  test("passes the settings file with the hooks to a work launch", () => {
    expect(claudeArgs("claude", agentRequest())).toContain(
      `/ext/${SETTINGS_FILE}`,
    );
  });

  // 偽の claude が持つ引数の名前と、本物がどれかの形で渡す引数の名前が、過不足なく同じである。
  // 限界: 本物の側は、`VARIANTS` が作る引数だけである。
  // `claudeArgs` に、条件つきの新しい引数を足したら、それを渡す形を `VARIANTS` にも足す。
  test("knows every argument that the real runner passes, and no other", () => {
    const real = new Set(
      VARIANTS.flatMap(([, overrides]) =>
        flagsOf(claudeArgs("claude", agentRequest(overrides))),
      ),
    );
    const known = new Set([
      ...VALUE_FLAGS,
      ...BOOLEAN_FLAGS,
      ...VARIADIC_FLAGS,
    ]);

    expect([...known].toSorted()).toEqual([...real].toSorted());
  });
});
