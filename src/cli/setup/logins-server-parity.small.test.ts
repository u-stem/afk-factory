import { describe, expect, test } from "bun:test";

import { locationsOf } from "@/cli/service/definition";
import {
  fakeHost,
  HOME,
  ROOT,
  TOOLS_DIR,
} from "@/cli/service/service.test-support";
import { checkLogins, claudeLoginCommand } from "@/cli/setup/logins";
import { loginCommandLine } from "@/server/infrastructure/agent/claude-login";
import { GH_PINNED_ENV } from "@/server/infrastructure/gh/gh-env";
import { AUTH_STATUS_ARGS } from "@/server/infrastructure/gh/gh-outcome";

// 層の規則で、CLI は server の内側を import できない。
// ログインの確かめの引数と環境は、CLI に写している。写しが、サーバーのものと食い違っていないかを、ここで突き合わせる。
async function ghCall() {
  const fake = fakeHost();
  await checkLogins(
    fake.host,
    locationsOf({}, ROOT, HOME),
    { PATH: `${TOOLS_DIR}:/usr/bin` },
    false,
  );
  return fake.toolCalls[0];
}

describe("the question about the gh login", () => {
  test("starts with the arguments that the server uses", async () => {
    expect(
      (await ghCall())?.command.slice(1, 1 + AUTH_STATUS_ARGS.length),
    ).toEqual([...AUTH_STATUS_ARGS]);
  });

  test("adds only the JSON output to them", async () => {
    expect(
      (await ghCall())?.command.slice(1 + AUTH_STATUS_ARGS.length),
    ).toEqual(["--json", "hosts"]);
  });

  test("has the pinned environment that the server uses", async () => {
    expect((await ghCall())?.env).toMatchObject(GH_PINNED_ENV);
  });
});

describe("claudeLoginCommand", () => {
  test.each([
    ["/Users/example/.local/share/afk-factory/claude"],
    ["/Users/my name/claude"],
    ["/Users/it's/claude"],
    ["/Users/$HOME/claude"],
  ])("agrees with the server on %j", (dir) => {
    expect(claudeLoginCommand(dir)).toBe(loginCommandLine(dir));
  });
});
