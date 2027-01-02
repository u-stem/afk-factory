import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeSandboxes } from "@tools/showcase/sandboxes";
import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";
import { z } from "zod";

import { readinessPrompt } from "@/server/application/work-item-readiness-prompts";
import { UNREADABLE } from "@/server/domain/ci-exposure";
import {
  COMMIT_TRAILER,
  hasCommitSignature,
} from "@/server/domain/commit-signature";
import { EXTENSION_TEMPLATE_FILES } from "@/server/domain/extension-repository";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { createLastUpdateFile } from "@/server/infrastructure/cli/last-update-file";
import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";
import {
  createGhReactions,
  createGhReplies,
} from "@/server/infrastructure/gh/gh-replies";
import {
  createGhRepositories,
  LIST_QUERY,
} from "@/server/infrastructure/gh/gh-repositories";
import { createGhRepositoryCreator } from "@/server/infrastructure/gh/gh-repository-creator";
import { VIEWER_LOGIN_QUERY } from "@/server/infrastructure/gh/gh-reviews";
import { createGitExtensionTemplate } from "@/server/infrastructure/git/git-extension-template";
import { createSbxReadiness } from "@/server/infrastructure/sandbox/sbx-readiness";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";
import { createSbxTool } from "@/server/infrastructure/sandbox/sbx-tool";
import { createSbxUsageReader } from "@/server/infrastructure/sandbox/sbx-usage";
import { tailscaleState } from "@/server/infrastructure/tailscale-state";

import { READINESS_MISSING_TEXTS } from "./fake-claude";
import { callLogPath, issuesPath, repositoryOverridePath } from "./fake-gh";
import { caffeinateScript, type Fakes, writeFakes } from "./fakes";

let root: string;
let fakes: Fakes;

// 偽物の答えを、確かめる項目だけの形で読む。
const loginAnswer = z.object({ loggedIn: z.boolean() });
// 偽物の答えのうち、起動の直後の突き合わせに使う項目だけの形。
const initAnswer = z.object({ plugins: z.array(z.unknown()) });
// 終わりの行から、構造化した答えだけを読む。
const resultAnswer = z.object({ structured_output: z.unknown() });
const repositoriesAnswer = z.object({
  data: z.object({
    viewer: z.object({
      repositories: z.object({
        nodes: z.array(z.record(z.string(), z.unknown())),
      }),
    }),
  }),
});

function nodesOf(output: string): Record<string, unknown>[] {
  return repositoriesAnswer.parse(JSON.parse(output)).data.viewer.repositories
    .nodes;
}

// 値が返るまで、短い間隔で確かめる。偽物が起動して書くまでの間を待つ。
async function pollFor<T>(read: () => T | undefined): Promise<T> {
  const giveUpAt = Date.now() + 5000;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() >= giveUpAt) throw new Error("Timed out waiting");
    await Bun.sleep(10);
  }
}

// 本物の git の代わりに、受け取った引数と設定のファイルを1行ずつ出すもの。包みの書き換えだけを確かめるため。
const ECHO_GIT = 'printf "%s\\n" "$@" "config=$GIT_CONFIG_GLOBAL"';

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "fakes-"));
  const echo = join(root, "echo-git");
  placeFakeCommand(echo, ECHO_GIT);
  fakes = await writeFakes(join(root, "fakes"), echo);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("writeFakes", () => {
  // macOS が新しい実行ファイルの初回の起動を検査する時間を、置き場ごとに払わないため。
  test("places every command as a link to one shared entry", () => {
    const commands = [
      "afktory",
      "caffeinate",
      "codex",
      "claude",
      "gh",
      "git",
      "open",
      "tailscale",
    ];
    const targets = commands.map((name) => readlinkSync(join(fakes.bin, name)));

    expect(new Set(targets)).toEqual(
      new Set([join(import.meta.dir, "fake-entry.sh")]),
    );
  });

  // 置いたパスに直に書くと、入口が書き換わり、ほかの置き場の偽物が壊れる。書いた側が、その場で落ちるようにする。
  test("forbids writing to the shared entry", () => {
    const mode = statSync(join(import.meta.dir, "fake-entry.sh")).mode;

    expect(mode & 0o222).toBe(0);
  });
});

async function run(command: string, args: readonly string[]): Promise<string> {
  const child = Bun.spawn([join(fakes.bin, command), ...args], {
    stdout: "pipe",
    stderr: "inherit",
  });
  return new Response(child.stdout).text();
}

async function exitCode(
  command: string,
  args: readonly string[],
): Promise<number> {
  const child = Bun.spawn([join(fakes.bin, command), ...args], {
    stdout: "ignore",
    stderr: "ignore",
  });
  return child.exited;
}

describe("fake claude", () => {
  // 本物の git で、偽の claude に1回だけ作業させ、できたコミットのメッセージを返す。
  async function commitMessage(settings: object | undefined): Promise<string> {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    const real = await writeFakes(join(root, "real"), realGit);
    const env = {
      ...process.env,
      PATH: `${real.bin}:${process.env.PATH ?? ""}`,
    };
    const work = join(root, "work");
    mkdirSync(work);
    writeFileSync(join(work, "fake-agent.json"), '{"mode":"commit"}');
    const mcpConfig = join(root, "mcp.json");
    writeFileSync(mcpConfig, '{"mcpServers":{}}');
    const settingsFile = join(root, "settings.json");
    if (settings !== undefined) {
      writeFileSync(settingsFile, JSON.stringify(settings));
    }
    const git = (...args: string[]) =>
      Bun.spawnSync([join(real.bin, "git"), ...args], { cwd: work, env });
    git("init", "--quiet");
    const child = Bun.spawn(
      [
        join(real.bin, "claude"),
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "dontAsk",
        "--tools",
        "Bash",
        "--mcp-config",
        mcpConfig,
        ...(settings === undefined ? [] : ["--settings", settingsFile]),
        "--",
        "Do the work.",
      ],
      { stdout: "ignore", stderr: "inherit", cwd: work, env },
    );
    await child.exited;
    return git("log", "-1", "--format=%B").stdout.toString();
  }

  test.each([
    ["the default signature", COMMIT_TRAILER],
    ["several lines", "Made by the factory\n\nReviewed-by: A"],
  ])(
    "commits with the signature of the settings file (%s)",
    async (_case, signature) => {
      const message = await commitMessage({
        attribution: { commit: signature, pr: "" },
      });

      expect(hasCommitSignature(message, signature)).toBe(true);
    },
  );

  test("commits without a signature when no settings file is given", async () => {
    expect((await commitMessage(undefined)).trim()).toBe("偽の claude の変更");
  });
});

describe("git wrapper", () => {
  test("sends GitHub URLs to the local origins", async () => {
    const output = await run("git", [
      "ls-remote",
      "https://github.com/acme/store-web.git",
    ]);
    expect(output.split("\n")[1]).toBe(
      `file://${fakes.origins}/acme/store-web.git`,
    );
  });

  test("passes other arguments through unchanged", async () => {
    const args = ["-c", "credential.helper=", "commit", "-m", "a b 'c'"];
    const output = await run("git", args);
    expect(output.split("\n").slice(0, args.length)).toEqual(args);
  });

  test("passes the public address of a GitHub account in a commit message", async () => {
    const args = [
      "commit",
      "-m",
      "fix: a\n\nCo-Authored-By: a <1+a@users.noreply.github.com>\nCo-Authored-By: b <2+b@users.noreply.github.com>",
    ];
    const output = await run("git", args);
    expect(output).toStartWith(args.join("\n"));
  });

  test.each([
    ["an SSH remote", "git@github.com:acme/store-web.git"],
    ["a URL without .git", "https://github.com/acme/store-web"],
    [
      "a URL beside a public address",
      "<1+a@users.noreply.github.com> https://github.com/acme/store-web",
    ],
    ["a public address without brackets", "ssh://a@users.noreply.github.com"],
  ])("refuses other arguments that reach GitHub (%s)", async (_case, arg) => {
    expect(await exitCode("git", ["ls-remote", arg])).toBe(2);
  });

  test("reads the config of the fakes instead of the user's", async () => {
    const output = await run("git", ["status"]);
    expect(output.split("\n")[1]).toBe(`config=${fakes.gitConfig}`);
  });
});

describe("claude wrapper", () => {
  test("reports a login", async () => {
    const output = await run("claude", ["auth", "status", "--json"]);
    expect(loginAnswer.parse(JSON.parse(output)).loggedIn).toBe(true);
  });

  test("reports no plugin when no plugin folder is given", async () => {
    const mcpConfig = join(root, "mcp.json");
    writeFileSync(mcpConfig, '{"mcpServers":{}}');
    const output = await run("claude", [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "dontAsk",
      "--tools",
      "Read",
      "--mcp-config",
      mcpConfig,
      "--json-schema",
      '{"type":"object","properties":{"title":{"type":"string"},"body":{"type":"string"}}}',
      "--",
      "Read the repository.",
    ]);
    const [init = ""] = output.split("\n");
    expect(initAnswer.parse(JSON.parse(init)).plugins).toEqual([]);
  });
});

describe("claude wrapper structured answers", () => {
  // 登録の前の確かめと同じく、`--json-schema` を渡す呼び出しを、偽の claude に流す。
  function structuredCall(jsonSchema: string, prompt: string) {
    const mcpConfig = join(root, "mcp.json");
    writeFileSync(mcpConfig, '{"mcpServers":{}}');
    return Bun.spawn(
      [
        join(fakes.bin, "claude"),
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "dontAsk",
        "--tools",
        "Read",
        "--mcp-config",
        mcpConfig,
        "--json-schema",
        jsonSchema,
        "--",
        prompt,
      ],
      { stdout: "pipe", stderr: "ignore", cwd: root },
    );
  }

  test("answers the readiness check in a shape that the factory reads", async () => {
    const prompt = readinessPrompt(
      {
        title: "検索を速くする",
        description: "",
        kind: "feature",
        product: null,
      },
      () => "n1",
    );
    const child = structuredCall(READINESS_FORMAT.jsonSchema, prompt);
    const lines = (await new Response(child.stdout).text())
      .split("\n")
      .filter((line) => line !== "");
    const result = resultAnswer.parse(JSON.parse(lines.at(-1) ?? ""));

    expect(READINESS_FORMAT.parse(result.structured_output)).toEqual([
      ...READINESS_MISSING_TEXTS,
    ]);
  });

  test("exits with 2 for a shape that it does not know", async () => {
    const child = structuredCall(
      '{"type":"object","properties":{"foo":{"type":"string"}}}',
      "Answer.",
    );

    expect(await child.exited).toBe(2);
  });
});

describe("open wrapper", () => {
  test("keeps the URLs it was asked to open, in order", async () => {
    await run("open", ["http://127.0.0.1:1/#sign-in=a"]);
    await run("open", ["http://127.0.0.1:1/#sign-in=b"]);

    expect(readFileSync(fakes.openedUrls, "utf8")).toBe(
      "http://127.0.0.1:1/#sign-in=a\nhttp://127.0.0.1:1/#sign-in=b\n",
    );
  });

  test("refuses anything but one URL", async () => {
    expect(await exitCode("open", ["-a", "Safari"])).toBe(2);
  });
});

describe("fake tailscale", () => {
  const SOCKET = "/data/phone/1.sock";
  const stateNow = async () => {
    const [status, serve] = await Promise.all([
      run("tailscale", ["status", "--json"]),
      run("tailscale", ["serve", "status", "--json"]),
    ]);
    return tailscaleState(status, serve, SOCKET);
  };

  test("answers in the shape that the server reads, before and after the command", async () => {
    const before = await stateNow();
    await run("tailscale", ["serve", "--bg", `unix:${SOCKET}`]);

    expect([before.kind, (await stateNow()).kind]).toEqual([
      "not_served",
      "ready",
    ]);
  });

  test("refuses what the server and the user never ask", async () => {
    expect(await exitCode("tailscale", ["funnel", "443"])).toBe(2);
  });
});

describe("the sbx wrapper", () => {
  const options = () => ({ command: join(fakes.bin, "sbx"), env: {} });

  test("has both logins and no sandbox", async () => {
    expect([
      await createSbxReadiness(options()).read(),
      await createSbxSandbox(options()).list(),
    ]).toEqual([null, []]);
  });

  test("answers the sample sandboxes in the shape that the server reads", async () => {
    await writeSandboxes(fakes.sbxState);
    const listed = await createSbxSandbox(options()).list();
    const name = listed?.find((one) => one.running)?.name ?? "";
    const usage = await createSbxUsageReader(options()).read(name);

    expect([
      listed?.map((one) => one.running),
      usage?.memory,
      usage?.containers?.map(({ name, state }) => [name, state]),
    ]).toEqual([
      [true, false],
      { used: 3 * 1024 ** 3, total: 8 * 1024 ** 3 },
      [
        ["db", "running"],
        ["migrate", "finished"],
        ["search", "unhealthy"],
      ],
    ]);
  });

  test("tells its version, and that it uses no disk", async () => {
    const tool = createSbxTool(options());

    expect([await tool.version(), await tool.disk()]).toEqual([
      { installed: true, version: "0.57.0" },
      { totalBytes: 0, bytesByName: new Map() },
    ]);
  });

  test("answers the disk of the sample sandboxes", async () => {
    await writeSandboxes(fakes.sbxState);
    const listed = await createSbxSandbox(options()).list();
    const disk = await createSbxTool(options()).disk();

    expect([...(disk?.bytesByName.keys() ?? [])]).toEqual(
      (listed ?? []).map((one) => one.name),
    );
  });

  test("lets the server stop and remove a sandbox", async () => {
    const sandbox = createSbxSandbox(options());

    expect([
      await sandbox.stop("afk-1"),
      await sandbox.remove("afk-1"),
    ]).toEqual([{ ok: true }, { ok: true }]);
  });

  test("refuses to make one", async () => {
    expect(await exitCode("sbx", ["--no-input", "create"])).toBe(2);
  });
});

describe("the CLI wrapper", () => {
  const CHECK = ["update", "--check", "--json", "--server-pid", "4321"];

  test("prints the report file as it is", async () => {
    writeFileSync(fakes.cliReport, "written by the test\n");

    expect(await run("afktory", CHECK)).toBe("written by the test\n");
  });

  test("starts with a report that has a new release", async () => {
    expect(JSON.parse(await run("afktory", CHECK))).toMatchObject({
      update: true,
      latest: { tag: "v0.22.0" },
    });
  });

  test.each([
    ["no arguments", []],
    ["another command", ["service", "stop"]],
    ["a real update", ["update"]],
    ["a check without the report", ["update", "--check"]],
    ["an extra argument", [...CHECK, "--now"]],
  ])(
    "refuses %s, so that it can never change anything",
    async (_name, args) => {
      expect(await exitCode("afktory", args)).toBe(2);
    },
  );

  describe("for the update that the screen starts", () => {
    const BACKGROUND = ["update", "--background", "--server-pid", "4321"];
    const RECORD_FORMAT = z.object({
      format: z.literal(1),
      pid: z.number(),
      from: z.object({ tag: z.string(), commit: z.string() }).nullable(),
      to: z.object({ tag: z.string(), commit: z.string() }).nullable(),
      phase: z.string(),
      outcome: z.string().nullable(),
      message: z.string().nullable(),
      startedAt: z.string(),
      updatedAt: z.string(),
    });

    // サーバーの環境と同じ並び。`XDG_DATA_HOME` の隣に、データのフォルダ(`data/repos`)がある。
    function serverFolders(): { xdg: string; data: string } {
      const xdg = join(root, "server", "xdg");
      const data = join(root, "server", "data");
      mkdirSync(xdg, { recursive: true });
      mkdirSync(join(data, "repos"), { recursive: true });
      return { xdg, data };
    }

    async function background(
      env: Record<string, string>,
    ): Promise<{ code: number; stderr: string }> {
      const child = Bun.spawn([join(fakes.bin, "afktory"), ...BACKGROUND], {
        stdout: "ignore",
        stderr: "pipe",
        env: { PATH: process.env["PATH"] ?? "", ...env },
      });
      const [stderr, code] = await Promise.all([
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code, stderr };
    }

    function recordOf(data: string) {
      return RECORD_FORMAT.parse(
        JSON.parse(readFileSync(join(data, "update.json"), "utf8")),
      );
    }

    test("writes a record of an update in progress, by default", async () => {
      const { xdg, data } = serverFolders();

      await background({ XDG_DATA_HOME: xdg });

      expect(recordOf(data)).toMatchObject({
        phase: "tools",
        outcome: null,
        message: null,
        to: { tag: "v0.22.0" },
      });
    });

    test("finds the data folder when XDG_DATA_HOME itself does not exist yet", async () => {
      const { xdg, data } = serverFolders();
      rmSync(xdg, { recursive: true });

      await background({ XDG_DATA_HOME: xdg });

      expect(existsSync(join(data, "update.json"))).toBe(true);
    });

    test.each([
      ["rolled-back", "rollback"],
      ["refused", "hold"],
      ["unconfirmed", "stop"],
    ])("writes a record that ends as %s", async (scenario, phase) => {
      const { xdg, data } = serverFolders();
      writeFileSync(fakes.cliUpdate, `${scenario}\n`);

      await background({ XDG_DATA_HOME: xdg });

      expect(recordOf(data)).toMatchObject({
        phase,
        outcome: scenario,
      });
    });

    test.each([
      ["updating", false],
      ["rolled-back", true],
      ["refused", false],
      ["unconfirmed", true],
    ])(
      "writes the time of the last update only when the service would have stopped (%s)",
      async (scenario, written) => {
        const { xdg, data } = serverFolders();
        writeFileSync(fakes.cliUpdate, `${scenario}\n`);

        await background({ XDG_DATA_HOME: xdg });

        const endedAtMs = createLastUpdateFile(
          join(data, "last-update.json"),
        ).endedAtMs();
        expect(endedAtMs !== null && endedAtMs <= Date.now()).toBe(written);
      },
    );

    test("gives a reason of its own to a record that ended", async () => {
      const { xdg, data } = serverFolders();
      writeFileSync(fakes.cliUpdate, "refused\n");

      await background({ XDG_DATA_HOME: xdg });

      expect(recordOf(data).message).toBe(
        "実行が進行中です。今更新すると、進行中の実行は一時停止になります。",
      );
    });

    test("ends the time of the record with 999 milliseconds, so that it is never before the start", async () => {
      const { xdg, data } = serverFolders();

      await background({ XDG_DATA_HOME: xdg });

      expect(recordOf(data).startedAt).toMatch(/\.999Z$/);
    });

    test("is refused with a sentence, and writes nothing, when the scenario is not-started", async () => {
      const { xdg, data } = serverFolders();
      writeFileSync(fakes.cliUpdate, "not-started\n");

      const result = await background({ XDG_DATA_HOME: xdg });

      expect([
        result.code,
        result.stderr,
        existsSync(join(data, "update.json")),
      ]).toEqual([1, "afktory: 更新は、すでに動いています。\n", false]);
    });

    test("ends with 0 and writes nothing when the scenario is lost", async () => {
      const { xdg, data } = serverFolders();
      writeFileSync(fakes.cliUpdate, "lost\n");

      const result = await background({ XDG_DATA_HOME: xdg });

      expect([result.code, existsSync(join(data, "update.json"))]).toEqual([
        0,
        false,
      ]);
    });

    test("refuses a scenario that it does not know", async () => {
      const { xdg } = serverFolders();
      writeFileSync(fakes.cliUpdate, "explode\n");

      expect((await background({ XDG_DATA_HOME: xdg })).code).toBe(2);
    });

    test("writes nothing without the data folder of the server", async () => {
      const xdg = join(root, "alone", "xdg");
      mkdirSync(xdg, { recursive: true });

      expect((await background({ XDG_DATA_HOME: xdg })).code).toBe(2);
    });

    test("writes nothing when it does not know where the data of the server is", async () => {
      expect((await background({})).code).toBe(2);
    });

    test("never touches launchd: it does not run launchctl", async () => {
      expect(
        readFileSync(join(fakes.bin, "afktory.body"), "utf8").includes(
          "launchctl",
        ),
      ).toBe(false);
    });
  });
});

describe("caffeinate wrapper", () => {
  function waitForRecordedPid(): Promise<number> {
    return pollFor(() => {
      const [name] = readdirSync(fakes.caffeinateState);
      return name === undefined ? undefined : Number(name);
    });
  }

  test("records its pid for the caller to find", async () => {
    const child = Bun.spawn([join(fakes.bin, "caffeinate"), "-i", "-w", "1"], {
      stdout: "ignore",
      stderr: "ignore",
    });

    const recorded = await waitForRecordedPid();
    child.kill();

    expect(recorded).toBe(child.pid);
  });

  test("removes its pid file when it is terminated", async () => {
    const child = Bun.spawn([join(fakes.bin, "caffeinate"), "-i", "-w", "1"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await waitForRecordedPid();

    child.kill("SIGTERM");

    expect(
      await pollFor(() =>
        readdirSync(fakes.caffeinateState).length === 0 ? true : undefined,
      ),
    ).toBe(true);
  });

  test("keeps waiting until it is killed", async () => {
    const child = Bun.spawn([join(fakes.bin, "caffeinate"), "-s", "-w", "1"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await waitForRecordedPid();

    await Bun.sleep(200);
    const exitedEarly = child.exitCode !== null;
    child.kill();

    expect(exitedEarly).toBe(false);
  });

  // 片付ける側が強制終了されると、誰も止めない。残り続けないことを確かめる。
  test.each([
    ["its folder", () => fakes.caffeinateState],
    ["its pid file", (pid: number) => join(fakes.caffeinateState, String(pid))],
  ])("ends by itself after %s is removed", async (_case, removed) => {
    const child = Bun.spawn([join(fakes.bin, "caffeinate"), "-i", "-w", "1"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      const pid = await waitForRecordedPid();

      rmSync(removed(pid), { recursive: true });

      expect(await pollFor(() => child.exitCode ?? undefined)).toBe(0);
    } finally {
      child.kill("SIGKILL");
    }
  });

  // 上限が誤って縮むと、見本や e2e の途中で終わる。24時間は待てないので、書き出した本文で確かめる。
  test("is written with a limit of 24 hours", () => {
    const body = readFileSync(join(fakes.bin, "caffeinate.body"), "utf8");

    expect(body).toContain("\nleft=86400\n");
  });

  test("ends by itself at the time limit and removes its pid file", async () => {
    const script = caffeinateScript(fakes.caffeinateState, 1);
    const child = Bun.spawn(["/bin/sh", "-c", script], {
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      await waitForRecordedPid();

      expect(await pollFor(() => child.exitCode ?? undefined)).toBe(0);
      expect(readdirSync(fakes.caffeinateState)).toEqual([]);
    } finally {
      child.kill("SIGKILL");
    }
  });
});

describe("gh wrapper", () => {
  test("answers the repositories found in the origins folder", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      `query=${LIST_QUERY}`,
    ]);

    expect(nodesOf(output).map((node) => node["nameWithOwner"])).toEqual([
      "acme/store-web",
    ]);
  });

  test("answers the permission written in the override file", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(override, JSON.stringify({ viewerPermission: "READ" }));

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      `query=${LIST_QUERY}`,
    ]);

    expect(nodesOf(output).map((node) => node["viewerPermission"])).toEqual([
      "READ",
    ]);
  });

  test("skips the folders that are still being built", async () => {
    mkdirSync(join(fakes.origins, ".work-1", "store-web.git"), {
      recursive: true,
    });

    const output = await run("gh", [
      "api",
      "graphql",
      "-f",
      `query=${LIST_QUERY}`,
    ]);

    expect(nodesOf(output)).toEqual([]);
  });

  test("answers the CI written in the override file", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(override, JSON.stringify({ ci: { secrets: ["NPM_TOKEN"] } }));

    const output = await run("gh", [
      "api",
      "repos/acme/store-web/actions/secrets?per_page=100",
      "--paginate",
      "--slurp",
    ]);

    expect(JSON.parse(output)).toEqual([
      { total_count: 1, secrets: [{ name: "NPM_TOKEN" }] },
    ]);
  });
});

describe("gh wrapper call log", () => {
  // 記録の行を、名前だけに直して読む。
  function calls(): string[] {
    return readFileSync(callLogPath(fakes.ghState), "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map(
        (line) => z.object({ call: z.string() }).parse(JSON.parse(line)).call,
      );
  }

  test("records the name of the table row that answered a query", async () => {
    await run("gh", ["api", "graphql", "-f", `query=${VIEWER_LOGIN_QUERY}`]);

    expect(calls()).toEqual(["isViewerLoginQuery"]);
  });

  test("records a query that no table row answers as graphqlAnswer", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    await run("gh", ["api", "graphql", "-f", `query=${LIST_QUERY}`]);

    expect(calls()).toEqual(["graphqlAnswer"]);
  });

  test("records the kind of a call that the table does not answer", async () => {
    await run("gh", ["auth", "status"]);

    expect(calls()).toEqual(["auth_status"]);
  });
});

describe("gh wrapper override file", () => {
  test("fails on a misspelled CI key instead of falling back to a safe one", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(override, JSON.stringify({ ci: { secret: ["NPM_TOKEN"] } }));

    expect(
      await exitCode("gh", ["api", "repos/acme/store-web/actions/permissions"]),
    ).toBe(1);
  });

  test("fails on a misspelled environment key", async () => {
    mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
      recursive: true,
    });
    const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(
      override,
      JSON.stringify({ ci: { environments: [{ name: "a", secret: [] }] } }),
    );

    expect(
      await exitCode("gh", ["api", "repos/acme/store-web/actions/permissions"]),
    ).toBe(1);
  });
});

// 偽の gh の答えが、本物の読み取り(`createGhCiExposure`)に、形が違うものとして断られないことを確かめる。
describe("gh wrapper read by the real CI reader", () => {
  const source = () =>
    createGhCiExposure({ command: join(fakes.bin, "gh"), timeoutMs: 20_000 });

  function addRepository(fullName: string, override: unknown): void {
    mkdirSync(join(fakes.origins, `${fullName}.git`), { recursive: true });
    const path = repositoryOverridePath(fakes.ghState, fullName);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(override));
  }

  test("reads a repository without a CI override as a safe one", async () => {
    addRepository("acme/store-web", {});

    expect(await source().read("acme/store-web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: [],
        organizationSecrets: [],
        environments: [],
        branchProtection: null,
        workflowPermissions: { tokenWrite: false, canApproveReviews: false },
        workflows: [],
      },
    });
  });

  test("reads a repository with exposed CI settings", async () => {
    addRepository("acme/store-web", {
      ci: {
        secrets: ["NPM_TOKEN"],
        environments: [{ name: "preview", secrets: ["API_KEY"] }],
        tokenWrite: true,
      },
    });

    expect(await source().read("acme/store-web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: ["NPM_TOKEN"],
        organizationSecrets: [],
        environments: [
          {
            name: "preview",
            restriction: "unrestricted",
            secrets: ["API_KEY"],
          },
        ],
        branchProtection: null,
        workflowPermissions: { tokenWrite: true, canApproveReviews: false },
        workflows: [],
      },
    });
  });

  test("reads an environment whose name needs encoding", async () => {
    addRepository("acme/store-web", {
      ci: { environments: [{ name: "qa env/1", secrets: ["API_KEY"] }] },
    });

    expect(await source().read("acme/store-web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: [],
        organizationSecrets: [],
        environments: [
          {
            name: "qa env/1",
            restriction: "unrestricted",
            secrets: ["API_KEY"],
          },
        ],
        branchProtection: null,
        workflowPermissions: { tokenWrite: false, canApproveReviews: false },
        workflows: [],
      },
    });
  });

  test("reads an environment limited to protected branches that leave out the agent", async () => {
    addRepository("acme/store-web", {
      ci: {
        environments: [
          { name: "production", secrets: ["API_KEY"], protectedBranches: true },
        ],
        protectionRules: ["main"],
        rulesets: [{ include: ["refs/heads/main"] }],
      },
    });

    expect(await source().read("acme/store-web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: [],
        organizationSecrets: [],
        environments: [{ name: "production", restriction: "restricted" }],
        branchProtection: {
          classicPatterns: ["main"],
          rulesetPatterns: ["refs/heads/main"],
        },
        workflowPermissions: { tokenWrite: false, canApproveReviews: false },
        workflows: [],
      },
    });
  });

  test("reads a repository outside the origins as unreadable", async () => {
    expect(await source().read("acme/nope")).toEqual({
      ok: true,
      value: {
        actionsEnabled: UNREADABLE,
        repositorySecrets: UNREADABLE,
        organizationSecrets: UNREADABLE,
        environments: UNREADABLE,
        branchProtection: null,
        workflowPermissions: UNREADABLE,
        workflows: UNREADABLE,
      },
    });
  });

  test.each([
    ["unknown ruleset key", { rulesets: [{ include: ["main"], includ: [] }] }],
    [
      "unknown environment key",
      { environments: [{ name: "a", secrets: [], protectedBranch: true }] },
    ],
    [
      "invalid enforcement",
      { rulesets: [{ include: ["main"], enforcement: "enabled" }] },
    ],
    ["invalid target", { rulesets: [{ include: ["main"], target: "tags" }] }],
  ])(
    "fails on a misspelled branch protection field (%s)",
    async (_case, ci) => {
      mkdirSync(join(fakes.origins, "acme", "store-web.git"), {
        recursive: true,
      });
      const override = repositoryOverridePath(fakes.ghState, "acme/store-web");
      mkdirSync(join(override, ".."), { recursive: true });
      writeFileSync(override, JSON.stringify({ ci }));

      expect(
        await exitCode("gh", [
          "api",
          "repos/acme/store-web/actions/permissions",
        ]),
      ).toBe(1);
    },
  );
});

describe("gh wrapper creating a pull request", () => {
  test("writes the pull request ref at the tip of the head branch", async () => {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    const real = await writeFakes(join(root, "real"), realGit);
    const bare = join(real.origins, "acme", "store-web.git");
    // 準備の失敗が、最後の比較の失敗に紛れないよう、終了コードを確かめる。
    const succeeded = (child: Bun.SyncSubprocess<"pipe", "pipe">) => {
      expect(child.exitCode).toBe(0);
      return child.stdout.toString().trim();
    };
    const git = (args: readonly string[]) =>
      succeeded(
        Bun.spawnSync([join(real.bin, "git"), `--git-dir=${bare}`, ...args]),
      );
    succeeded(
      Bun.spawnSync([join(real.bin, "git"), "init", "--quiet", "--bare", bare]),
    );
    const tree = git(["mktree"]);
    const tip = git(["commit-tree", tree, "-m", "Initial commit"]);
    git(["update-ref", "refs/heads/feature/afk-1", tip]);

    succeeded(
      Bun.spawnSync([
        join(real.bin, "gh"),
        "pr",
        "create",
        "-R",
        "acme/store-web",
        "--head",
        "feature/afk-1",
        "--base",
        "main",
      ]),
    );

    expect(git(["rev-parse", "refs/pull/1/head"])).toBe(tip);
  });
});

// 偽の gh が、本物の書き込み(`createGhReplies`)を受けて、GitHub には何も書かずに答えることを確かめる。
describe("gh wrapper written to by the real writer", () => {
  const writer = () =>
    createGhReplies({
      command: join(fakes.bin, "gh"),
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  // PR 5 のコメントと、PR を作ったリポジトリの名前を、置き場に置く。
  function addPullRequest(): void {
    writeFileSync(
      join(fakes.ghState, "comments-5.json"),
      JSON.stringify({
        since: "2026-12-09T00:00:00.000Z",
        comments: [
          {
            kind: "review_comment",
            id: "PRRC_1",
            databaseId: 1,
            body: "なぜですか?",
            path: "a.ts",
            line: 3,
            diffHunk: "@@",
          },
        ],
      }),
    );
    writeFileSync(join(fakes.ghState, "pr-repo-5"), "acme/store-web");
  }

  function posted(): unknown[] {
    return readFileSync(join(fakes.ghState, "posted.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
  }

  test("answers a reply in a thread with the URL of the comment", async () => {
    addPullRequest();

    expect(
      await writer().replyToThread({
        threadId: "PRRT_PRRC_1",
        body: "<!-- afktory -->",
      }),
    ).toEqual({
      ok: true,
      comment: {
        nodeId: "PRRC_fake_1",
        url: "https://github.com/acme/store-web/pull/5#discussion_r1",
      },
    });
  });

  test("answers a comment on a pull request with the URL of the comment", async () => {
    addPullRequest();

    expect(
      await writer().commentOnPullRequest({
        pullRequestId: "PR_5",
        body: "<!-- afktory -->",
      }),
    ).toEqual({
      ok: true,
      comment: {
        nodeId: "IC_fake_1",
        url: "https://github.com/acme/store-web/pull/5#issuecomment-1",
      },
    });
  });

  test("keeps the body that looks like a file name as text in the log of the writes", async () => {
    addPullRequest();

    await writer().commentOnPullRequest({
      pullRequestId: "PR_5",
      body: "@/etc/passwd",
    });

    expect(posted()).toEqual([
      { number: 5, kind: "add_comment", body: "@/etc/passwd" },
    ]);
  });

  test("numbers the comments that it answers", async () => {
    addPullRequest();
    await writer().commentOnPullRequest({ pullRequestId: "PR_5", body: "a" });

    expect(
      await writer().commentOnPullRequest({ pullRequestId: "PR_5", body: "b" }),
    ).toMatchObject({ ok: true, comment: { nodeId: "IC_fake_2" } });
  });

  test("refuses a write to a pull request that it does not know", async () => {
    expect(
      await writer().commentOnPullRequest({ pullRequestId: "PR_9", body: "a" }),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers that a thread was resolved", async () => {
    addPullRequest();

    expect(await writer().resolveThread({ threadId: "PRRT_PRRC_1" })).toEqual({
      ok: true,
    });
  });

  test("keeps the thread that was resolved in the log, and writes no comment", async () => {
    addPullRequest();
    await writer().resolveThread({ threadId: "PRRT_PRRC_1" });

    expect([
      readFileSync(join(fakes.ghState, "resolved-threads.jsonl"), "utf8"),
      existsSync(join(fakes.ghState, "posted.jsonl")),
    ]).toEqual(['{"number":5,"thread":"PRRT_PRRC_1"}\n', false]);
  });

  test("answers that the reaction of eyes was added, whatever the kind of the comment", async () => {
    const reactions = createGhReactions({
      command: join(fakes.bin, "gh"),
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

    expect(await reactions.addEyes({ subjectId: "PRRC_1" })).toEqual({
      ok: true,
    });
  });

  test("keeps the subject of a reaction in the log, and writes no comment", async () => {
    const reactions = createGhReactions({
      command: join(fakes.bin, "gh"),
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });
    await reactions.addEyes({ subjectId: "PRRC_1" });

    expect([
      readFileSync(join(fakes.ghState, "reactions.jsonl"), "utf8"),
      existsSync(join(fakes.ghState, "posted.jsonl")),
    ]).toEqual(['{"subject":"PRRC_1"}\n', false]);
  });

  test("refuses to resolve a thread that it does not know", async () => {
    expect(await writer().resolveThread({ threadId: "PRRT_PRRC_9" })).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });
});

// 偽の gh と git の包みが、拡張リポジトリを新しく作る流れの、本物の道具(作る gh、テンプレートを push する git、名前で引く gh)を受けて動くことを確かめる。
describe("wrappers used by the creation of an extension repository", () => {
  const TEMPLATE_DIR = join(
    import.meta.dir,
    "..",
    "..",
    "templates",
    "product-extension",
  );

  // 偽物を PATH の先頭に置いた、サーバーの環境で、本物のコードを動かす。HOME は一時フォルダにして、利用者の設定を読ませない。
  async function create(argument: string) {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    const real = await writeFakes(join(root, "real"), realGit);
    const env = {
      PATH: `${real.bin}:${process.env.PATH ?? ""}`,
      HOME: join(root, "home"),
    };
    const gh = join(real.bin, "gh");
    const created = await createGhRepositoryCreator({
      command: gh,
      env,
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
    }).createPrivate(argument);
    if (!created.ok) throw new Error("The fake gh did not create it");
    const prepared = createGitExtensionTemplate({
      directory: TEMPLATE_DIR,
      names: EXTENSION_TEMPLATE_FILES,
      env,
      timeoutMs: 20_000,
      sleep: async () => undefined,
    }).prepare({ name: "Reviewer", email: "r@example.com" }, COMMIT_TRAILER);
    if (!prepared.ok) throw new Error(prepared.detail);
    const pushed = await prepared.push(created.fullName);
    const found = await createGhRepositories({
      command: gh,
      timeoutMs: 20_000,
      listTimeoutMs: 20_000,
      listPageCap: 1,
    }).findByName(created.fullName);
    const origin = join(real.origins, `${created.fullName}.git`);
    return { created, pushed, found, origin };
  }

  test("creates the repository under the login user when no owner is given", async () => {
    expect((await create("blog-extension")).created).toEqual({
      ok: true,
      fullName: "kumo-labs/blog-extension",
    });
  });

  test("creates the repository under the owner that is given", async () => {
    expect((await create("acme/blog-extension")).created).toEqual({
      ok: true,
      fullName: "acme/blog-extension",
    });
  });

  test("pushes the template to the main branch of the created origin", async () => {
    const { pushed, origin } = await create("blog-extension");

    const files = Bun.spawnSync([
      "git",
      `--git-dir=${origin}`,
      "ls-tree",
      "-r",
      "--name-only",
      "main",
    ])
      .stdout.toString()
      .trim()
      .split("\n");
    expect([pushed, files]).toEqual([
      { ok: true },
      ["README.md", "settings.json"],
    ]);
  });

  test("answers a lookup by name with a private repository of the login user", async () => {
    const { found } = await create("blog-extension");

    expect(found).toMatchObject({
      ok: true,
      value: {
        viewerLogin: "kumo-labs",
        repository: {
          fullName: "kumo-labs/blog-extension",
          isPrivate: true,
          permission: "ADMIN",
        },
      },
    });
  });

  test("refuses to create a name that is taken", async () => {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    const real = await writeFakes(join(root, "taken"), realGit);
    mkdirSync(join(real.origins, "acme", "blog-extension.git"), {
      recursive: true,
    });

    const answer = await createGhRepositoryCreator({
      command: join(real.bin, "gh"),
      env: { PATH: `${real.bin}:${process.env.PATH ?? ""}` },
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
    }).createPrivate("acme/Blog-Extension");

    expect(answer).toEqual({
      ok: false,
      outcome: "refused",
      code: "name_taken",
    });
  });
});

describe("gh wrapper read by the real Issue reader", () => {
  const reader = () =>
    createGhIssues({
      command: join(fakes.bin, "gh"),
      timeoutMs: 20_000,
      pageCap: 2,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  function addRepository(fullName: string, issues?: unknown): void {
    mkdirSync(join(fakes.origins, `${fullName}.git`), { recursive: true });
    if (issues === undefined) return;
    const path = issuesPath(fakes.ghState, fullName);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(issues));
  }

  const ISSUES = {
    issues: [
      {
        id: "I_blog_1",
        number: 14,
        title: "Add search",
        body: "Search the posts.",
        labeledAt: "2026-12-09T10:00:00Z",
      },
    ],
  };

  test("reads the Issue as one that the viewer labeled", async () => {
    addRepository("acme/blog", ISSUES);

    const answer = await reader().readLabeledIssues("acme/blog", "afk-agent");

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({
        viewerId: "U_viewer",
        issues: [
          expect.objectContaining({
            readable: true,
            id: "I_blog_1",
            number: 14,
            url: "https://github.com/acme/blog/issues/14",
            title: "Add search",
            events: [
              expect.objectContaining({
                kind: "labeled",
                actor: { kind: "user", id: "U_viewer" },
              }),
            ],
          }),
        ],
      }),
    });
  });

  test("does not read an Issue that is closed as one that carries the label", async () => {
    addRepository("acme/blog", {
      issues: [{ ...ISSUES.issues[0], state: "CLOSED" }],
    });

    const answer = await reader().readLabeledIssues("acme/blog", "afk-agent");

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ issues: [] }),
    });
  });

  test("reads the state of an Issue that is open, one that is closed and one that is not there", async () => {
    addRepository("acme/blog", {
      issues: [
        ISSUES.issues[0],
        {
          id: "I_blog_2",
          number: 15,
          title: "Add tags",
          body: "Tag the posts.",
          labeledAt: "2026-12-09T10:00:00Z",
          state: "CLOSED",
        },
      ],
    });

    const answer = await reader().readIssueStates([
      "I_blog_1",
      "I_blog_2",
      "I_missing",
    ]);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        ["I_blog_1", "open"],
        ["I_blog_2", "closed"],
      ]),
    });
  });

  test("writes the comment on an Issue in its own log and answers with its URL", async () => {
    addRepository("acme/blog", ISSUES);

    const answer = await reader().commentOnIssue({
      issueId: "I_blog_1",
      body: "<!-- afktory -->",
    });

    expect(answer).toEqual({
      ok: true,
      comment: {
        nodeId: "IC_fake_1",
        url: "https://github.com/acme/blog/issues/14#issuecomment-1",
      },
    });
  });

  test("keeps the comment on an Issue apart from the writes to pull requests", async () => {
    addRepository("acme/blog", ISSUES);

    await reader().commentOnIssue({
      issueId: "I_blog_1",
      body: "<!-- afktory -->",
    });

    expect(
      readFileSync(join(fakes.ghState, "issue-comments.jsonl"), "utf8").trim(),
    ).toBe(
      JSON.stringify({
        repository: "acme/blog",
        number: 14,
        body: "<!-- afktory -->",
      }),
    );
  });

  test("refuses a comment on an Issue that it does not know", async () => {
    addRepository("acme/blog", ISSUES);

    const answer = await reader().commentOnIssue({
      issueId: "I_missing",
      body: "x",
    });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("closes the Issue in the store and logs it", async () => {
    addRepository("acme/blog", ISSUES);

    await reader().closeIssue("I_blog_1");

    expect(await reader().readIssueStates(["I_blog_1"])).toEqual({
      ok: true,
      value: new Map([["I_blog_1", "closed"]]),
    });
  });

  test("keeps the closing of an Issue in its own log", async () => {
    addRepository("acme/blog", ISSUES);

    await reader().closeIssue("I_blog_1");

    expect(
      readFileSync(join(fakes.ghState, "issue-closures.jsonl"), "utf8").trim(),
    ).toBe(JSON.stringify({ repository: "acme/blog", number: 14 }));
  });

  test("refuses to close an Issue that it does not know", async () => {
    addRepository("acme/blog", ISSUES);

    expect(await reader().closeIssue("I_missing")).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });

  test("reads a repository without a file as one without Issues", async () => {
    addRepository("acme/blog");

    const answer = await reader().readLabeledIssues("acme/blog", "afk-agent");

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ issues: [], labelExists: false }),
    });
  });

  test("reads a repository outside the origins as unreadable", async () => {
    const answer = await reader().readLabeledIssues("acme/news", "afk-agent");

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("creates the label once and says that it exists the second time", async () => {
    addRepository("acme/blog");

    const first = await reader().createLabel("acme/blog", "afk-agent");
    const second = await reader().createLabel("acme/blog", "AFK-agent");

    expect([first, second]).toEqual([
      { ok: true, outcome: "created" },
      { ok: true, outcome: "exists" },
    ]);
  });

  test("reads the label as there after it was created", async () => {
    addRepository("acme/blog");
    await reader().createLabel("acme/blog", "afk-agent");

    const answer = await reader().readLabeledIssues("acme/blog", "afk-agent");

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ labelExists: true }),
    });
  });
});
