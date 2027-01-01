import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  REVIEW_METHODS,
  WORK_METHODS,
} from "@/server/application/bundled-methods.test-support";
import { ExtensionWriteError } from "@/server/application/ports/extension-store";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { existingInstructionPath } from "@/server/domain/claude-md";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import {
  type MergedExtensions,
  mergeExtensions,
  type ProductStageExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import { designMethodsIn } from "@/server/domain/stage-methods";
import {
  commitToClone,
  folder,
  git,
  seed,
  useScratch,
} from "@/server/infrastructure/agent/extension-clone.test-support";
import {
  createExtensionStore,
  FACTORY_PR_TEMPLATE,
  FACTORY_SETUP_STAGE,
  FACTORY_STAGE,
  loadFactoryFiles,
  readRepositoryStage,
} from "@/server/infrastructure/agent/extension-files";
import { removeInstructionNotes } from "@/server/infrastructure/agent/instruction-notes";
import { readProductStage } from "@/server/infrastructure/agent/product-stage";

// 設計の節の書き方のファイル。頼みの文に入れずに、エージェントに読ませる。
const SECTION_METHOD = /^afk-design-/;

const FULL_NAME = "acme/blog";

const FACTORY_STAGE_DIR = join(import.meta.dir, "factory-stage");

// 本体の指示のファイルの記録。どの実行の記録にも、届け先によらず、すべてが先頭に入る。
const FACTORY_INSTRUCTION_RECORDS = [
  "instructions.md",
  "instructions-github.md",
  "instructions-work.md",
].map((name) => ({
  kind: "instructions" as const,
  name,
  stage: "factory" as const,
  sha: null,
}));

// 本体の初期設定の skill のフォルダ。ソースの `factory-stage/skills/` の下にある。
const BUNDLED_SKILL_DIR = join(FACTORY_STAGE_DIR, "skills", "initial-setup");

// このサーバーが待ち受けているポート。`.mcp.json` が、このポートの自分自身を指していたら、渡さない。
const FACTORY_PORTS = [23501, 23500];

let runDir: string;

useScratch();

beforeEach(() => {
  runDir = join(folder, "run");
  mkdirSync(runDir);
});

afterEach(() => {
  mock.restore();
});

function jsonText(value: unknown): string {
  return JSON.stringify(value);
}

describe("FACTORY_STAGE", () => {
  test("is the factory stage with no pinned commit", () => {
    expect([FACTORY_STAGE.stage, FACTORY_STAGE.sha]).toEqual(["factory", null]);
  });

  test("asks the agent to leave push and pull requests to the factory", () => {
    expect(FACTORY_STAGE.instructions[0]?.content).toContain("push、PR の作成");
  });

  test("leaves the co-author trailer to the commit attribution setting", () => {
    expect(FACTORY_STAGE.instructions[0]?.content).not.toContain(
      "Co-Authored-By",
    );
  });

  test("denies git push and gh", () => {
    expect(FACTORY_STAGE.deny).toEqual(["Bash(git push:*)", "Bash(gh:*)"]);
  });

  test("has no skills, agents, MCP servers or allowed rules", () => {
    expect([
      FACTORY_STAGE.skills,
      FACTORY_STAGE.agents,
      FACTORY_STAGE.mcpServers,
      FACTORY_STAGE.allow,
      FACTORY_STAGE.skipped,
    ]).toEqual([[], [], {}, [], []]);
  });

  test("reserves the name of the MCP server that reads GitHub", () => {
    expect(FACTORY_STAGE.reserved).toEqual(["afk-github"]);
  });
});

describe("FACTORY_SETUP_STAGE", () => {
  test("is the factory stage with the bundled setup skill", () => {
    expect(FACTORY_SETUP_STAGE.skills).toEqual([
      { name: "initial-setup", source: BUNDLED_SKILL_DIR },
    ]);
  });

  test("reserves the name of the bundled skill on top of the factory's names", () => {
    expect(FACTORY_SETUP_STAGE.reserved).toEqual([
      "afk-github",
      "initial-setup",
    ]);
  });

  test("differs from the ordinary factory stage only by the skill and the reserved name", () => {
    expect({
      ...FACTORY_SETUP_STAGE,
      skills: FACTORY_STAGE.skills,
      reserved: FACTORY_STAGE.reserved,
    }).toEqual(FACTORY_STAGE);
  });

  test("bundles a SKILL.md that can be read", async () => {
    expect(
      await Bun.file(join(BUNDLED_SKILL_DIR, "SKILL.md")).text(),
    ).toStartWith("---\nname: initial-setup\n");
  });

  test("does not let a repository skill of the same name take its place", async () => {
    const sha = await commitToClone({
      ".claude/skills/initial-setup/SKILL.md": "the repository's own",
    });
    const repository = await readRepositoryStage(
      git,
      FULL_NAME,
      sha,
      FACTORY_PORTS,
    );

    expect(mergeExtensions([FACTORY_SETUP_STAGE, repository])).toEqual({
      ok: false,
      errors: [
        { kind: "reserved_name", name: "initial-setup", stage: "repository" },
      ],
    });
  });

  test.each([["Initial-Setup"], ["INITIAL-SETUP"]])(
    "does not let a repository skill named %s take its place on a case-insensitive file system",
    async (name) => {
      const sha = await commitToClone({
        [`.claude/skills/${name}/SKILL.md`]: "the repository's own",
      });
      const repository = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect(mergeExtensions([FACTORY_SETUP_STAGE, repository])).toEqual({
        ok: false,
        errors: [
          { kind: "reserved_name", name: "initial-setup", stage: "repository" },
        ],
      });
    },
  );

  test("lets a repository skill of the same name through on the ordinary stage", async () => {
    const sha = await commitToClone({
      ".claude/skills/initial-setup/SKILL.md": "the repository's own",
    });
    const repository = await readRepositoryStage(
      git,
      FULL_NAME,
      sha,
      FACTORY_PORTS,
    );

    expect(mergeExtensions([FACTORY_STAGE, repository]).ok).toBe(true);
  });
});

describe("FACTORY_PR_TEMPLATE", () => {
  test("is the bundled pull request template", () => {
    expect(FACTORY_PR_TEMPLATE.split("\n")).toContain("## 何が変わるか");
  });

  test("keeps the comments of the bundled file, which are instructions", async () => {
    const raw = await Bun.file(
      join(FACTORY_STAGE_DIR, "pr-template.md"),
    ).text();
    const commentsOf = (text: string): readonly string[] =>
      text.match(/<!--[\s\S]*?-->/g) ?? [];
    const instructions = commentsOf(raw).filter(
      (comment) => !/^<!--\s*理由:/.test(comment),
    );

    expect(instructions).not.toEqual([]);
    expect(commentsOf(FACTORY_PR_TEMPLATE)).toEqual(instructions);
  });
});

describe("loadFactoryFiles", () => {
  const NOTE = "<!--\n理由: x\n消してよい条件: y\n-->\n";

  // 本体のフォルダの写しを作り、1つのファイルの先頭に文を足して、写しのパスを返す。
  async function stageWith(path: string, added: string): Promise<string> {
    const dir = join(folder, "stage");
    cpSync(FACTORY_STAGE_DIR, dir, { recursive: true });
    const file = Bun.file(join(dir, path));
    await file.write(added + ((await file.exists()) ? await file.text() : ""));
    return dir;
  }

  test("leaves the reasons out of the instructions", async () => {
    const files = await loadFactoryFiles(
      await stageWith("instructions.md", NOTE),
    );

    expect(files.ordinary.instructions).toEqual(FACTORY_STAGE.instructions);
  });

  test("leaves the reasons out of the pull request template", async () => {
    const files = await loadFactoryFiles(
      await stageWith("pr-template.md", NOTE),
    );

    expect(files.prTemplate).toBe(FACTORY_PR_TEMPLATE);
  });

  test("fails when a bundled method file replaces nothing", async () => {
    const dir = await stageWith("methods/afk-design-datas.md", "x");

    expect(await failureMessage(loadFactoryFiles(dir))).toBe(
      "The bundled method afk-design-datas.md is invalid: unknown_method",
    );
  });

  // 頼みの文のテストは、この見本を使う。食い違うと、エージェントに渡らない文を確かめることになる。
  test("bundles the methods that the tests of the prompts use", () => {
    expect(
      FACTORY_STAGE.methods
        ?.filter(({ name }) => !SECTION_METHOD.test(name))
        .map(({ name, content }) => ({ name, content: content.trim() })),
    ).toEqual(
      [...WORK_METHODS, ...REVIEW_METHODS].toSorted((x, y) =>
        x.name < y.name ? -1 : 1,
      ),
    );
  });

  test("starts even when the system left a hidden file among the methods", async () => {
    const files = await loadFactoryFiles(
      await stageWith("methods/.DS_Store", "x"),
    );

    expect(files.ordinary.methods).toEqual(FACTORY_STAGE.methods);
  });

  test.each([
    ["instructions.md"],
    ["instructions-github.md"],
    ["instructions-work.md"],
    ["pr-template.md"],
    ["methods/afk-design-data.md"],
    ["skills/initial-setup/SKILL.md"],
    ["skills/initial-setup/references/more.md"],
  ])("fails when a reason in %s is not closed", async (path) => {
    const dir = await stageWith(path, "<!-- 理由: x\n");

    expect(await failureMessage(loadFactoryFiles(dir))).toContain(
      `${path}: a comment that starts with "理由:" is not closed`,
    );
  });
});

describe("readRepositoryStage", () => {
  test("reads nothing from an empty repository", async () => {
    const sha = await commitToClone({ "README.md": "hello" });

    expect(
      await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS),
    ).toEqual({
      stage: "repository",
      sha,
      instructions: [],
      skills: [],
      agents: [],
      mcpServers: {},
      allow: [],
      deny: [],
      methods: [],
      reserved: [],
      skipped: [],
    });
  });

  describe("methods", () => {
    const DIR = ".afktory/methods";
    const readMethods = async (
      files: Readonly<Record<string, string>>,
      extra?: Parameters<typeof commitToClone>[1],
    ) => {
      const sha = await commitToClone(files, extra);
      const { methods, skipped } = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );
      return { methods, skipped };
    };

    test("reads the files that replace a method", async () => {
      expect(
        await readMethods({
          [`${DIR}/afk-design-data.md`]: "data",
          ".afktory/config.json": "{}",
        }),
      ).toEqual({
        methods: [{ name: "afk-design-data.md", content: "data" }],
        skipped: [],
      });
    });

    test("leaves out what it cannot pass, with the reason", async () => {
      expect(
        await readMethods(
          {
            [`${DIR}/afk-design-data.md`]: " \n",
            [`${DIR}/afk-design-flow.md`]: "x".repeat(4001),
            [`${DIR}/drafts/afk-design-data.md`]: "x",
            [`${DIR}/README.md`]: "x",
          },
          { links: { [`${DIR}/afk-design-screen.md`]: "../../CLAUDE.md" } },
        ),
      ).toEqual({
        methods: [],
        skipped: [
          `${DIR}/README.md: ignored because it is not the name of a method file that can be replaced`,
          `${DIR}/afk-design-data.md: ignored because it is blank, so the method is not replaced`,
          `${DIR}/afk-design-flow.md: ignored because it is longer than a method file may be`,
          `${DIR}/afk-design-screen.md: ignored because it is a symbolic link`,
          `${DIR}/drafts/afk-design-data.md: ignored because it is not the name of a method file that can be replaced`,
        ],
      });
    });

    test("leaves out the reason that a copy of a bundled file carries", async () => {
      expect(
        await readMethods({
          [`${DIR}/afk-review-ui.md`]: `<!--\n理由: ${"x".repeat(1500)}\n-->\n\nour way`,
          [`${DIR}/afk-review-security.md`]: "<!-- 理由: x -->\n",
        }),
      ).toEqual({
        methods: [{ name: "afk-review-ui.md", content: "our way" }],
        skipped: [
          `${DIR}/afk-review-security.md: ignored because it is blank, so the method is not replaced`,
        ],
      });
    });

    test("reads the former folder while the present one has no methods", async () => {
      expect(
        await readMethods({
          ".afk-factory/methods/afk-design-data.md": "data",
          ".afk-factory/methods/README.md": "x",
          ".afktory/config.json": "{}",
        }),
      ).toEqual({
        methods: [{ name: "afk-design-data.md", content: "data" }],
        skipped: [
          ".afk-factory/methods/README.md: ignored because it is not the name of a method file that can be replaced",
        ],
      });
    });

    test("leaves the former folder alone when the present one has a method", async () => {
      expect(
        await readMethods({
          ".afk-factory/methods/afk-design-flow.md": "former",
          [`${DIR}/afk-design-data.md`]: "data",
        }),
      ).toEqual({
        methods: [{ name: "afk-design-data.md", content: "data" }],
        skipped: [],
      });
    });

    test("notes once a folder whose name differs only in case", async () => {
      expect(
        await readMethods({
          ".afktory/Methods/afk-design-data.md": "x",
          ".afktory/Methods/afk-design-flow.md": "x",
        }),
      ).toEqual({
        methods: [],
        skipped: [
          `.afktory/Methods: ignored because the folder must be named ${DIR}`,
        ],
      });
    });

    test("notes a folder that is a symbolic link", async () => {
      expect(
        await readMethods({ "x.md": "x" }, { links: { [DIR]: "../shared" } }),
      ).toEqual({
        methods: [],
        skipped: [`${DIR}: ignored because it is a symbolic link`],
      });
    });

    test("notes a file in the place of the folder", async () => {
      expect(await readMethods({ [DIR]: "x" })).toEqual({
        methods: [],
        skipped: [`${DIR}: ignored because it is a file, not a folder`],
      });
    });

    test("leaves out a file whose content cannot be read", async () => {
      const sha = await commitToClone({ [`${DIR}/afk-design-data.md`]: "x" });

      const { methods, skipped } = await readRepositoryStage(
        { ...git, readFile: async () => undefined },
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect([methods, skipped]).toEqual([
        [],
        [
          `${DIR}/afk-design-data.md: ignored because its content could not be read`,
        ],
      ]);
    });

    test("reads the commit that the run started from, not a later one", async () => {
      const path = `${DIR}/afk-design-data.md`;
      const start = await commitToClone({ [path]: "before" });
      await commitToClone({ [path]: "after" });

      const { methods } = await readRepositoryStage(
        git,
        FULL_NAME,
        start,
        FACTORY_PORTS,
      );

      expect(methods).toEqual([
        { name: "afk-design-data.md", content: "before" },
      ]);
    });
  });

  test("reads the root CLAUDE.md as instructions", async () => {
    const sha = await commitToClone({ "CLAUDE.md": "be careful" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "CLAUDE.md", content: "be careful" }]);
  });

  test("reads .claude/CLAUDE.md as instructions", async () => {
    const sha = await commitToClone({ ".claude/CLAUDE.md": "dot rules" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: ".claude/CLAUDE.md", content: "dot rules" }]);
  });

  test("reads the root CLAUDE.md and then .claude/CLAUDE.md when both exist", async () => {
    const sha = await commitToClone({
      ".claude/CLAUDE.md": "dot rules",
      "CLAUDE.md": "root rules",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([
      { name: "CLAUDE.md", content: "root rules" },
      { name: ".claude/CLAUDE.md", content: "dot rules" },
    ]);
  });

  test("reads AGENTS.md when neither CLAUDE.md exists", async () => {
    const sha = await commitToClone({ "AGENTS.md": "agent rules" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "AGENTS.md", content: "agent rules" }]);
  });

  test("does not read AGENTS.md when the root CLAUDE.md exists", async () => {
    const sha = await commitToClone({
      "AGENTS.md": "agent rules",
      "CLAUDE.md": "root rules",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "CLAUDE.md", content: "root rules" }]);
  });

  test("does not read AGENTS.md when .claude/CLAUDE.md exists", async () => {
    const sha = await commitToClone({
      ".claude/CLAUDE.md": "dot rules",
      "AGENTS.md": "agent rules",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: ".claude/CLAUDE.md", content: "dot rules" }]);
  });

  test.each([
    ["a nested CLAUDE.md", "sub/CLAUDE.md"],
    ["a nested AGENTS.md", "sub/AGENTS.md"],
  ])("does not read %s", async (_name, path) => {
    const sha = await commitToClone({ [path]: "ignored" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([]);
  });

  test.each([
    "claude.md",
    "Claude.md",
    "CLAUDE.MD",
    "agents.md",
    "Agents.md",
    ".claude/claude.md",
    ".Claude/Claude.md",
  ])("reads %s as instructions under its own spelling", async (path) => {
    const sha = await commitToClone({ [path]: "rules" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: path, content: "rules" }]);
  });

  test("does not read a differently cased AGENTS.md when a differently cased CLAUDE.md exists", async () => {
    const sha = await commitToClone({
      "agents.md": "agent rules",
      "Claude.md": "root rules",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "Claude.md", content: "root rules" }]);
  });

  test("prefers the exact spelling when paths differ only by case", async () => {
    const sha = await commitToClone(
      {},
      {
        blobs: {
          "claude.md": "lower",
          "CLAUDE.md": "exact",
          "Claude.md": "mixed",
        },
      },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "CLAUDE.md", content: "exact" }]);
  });

  test("picks the first in name order when no spelling is exact", async () => {
    const sha = await commitToClone(
      {},
      {
        blobs: {
          "claude.md": "lower",
          "Claude.md": "mixed",
          "cLAUDE.md": "odd",
        },
      },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "Claude.md", content: "mixed" }]);
  });

  test("resolves the root and .claude names separately", async () => {
    const sha = await commitToClone(
      {},
      {
        blobs: {
          "claude.md": "root lower",
          "CLAUDE.md": "root exact",
          ".claude/claude.md": "dot lower",
        },
      },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([
      { name: "CLAUDE.md", content: "root exact" },
      { name: ".claude/claude.md", content: "dot lower" },
    ]);
  });

  // 読むパスを、追跡しているパスから選んだものに限る。入れ子の指示のファイルや、ほかのファイルは読まない。
  async function readPaths(sha: string): Promise<string[]> {
    const paths: string[] = [];
    const spy: GitWorkspace = {
      ...git,
      readFile: (fullName, readSha, path) => {
        paths.push(path);
        return git.readFile(fullName, readSha, path);
      },
    };
    await readRepositoryStage(spy, FULL_NAME, sha, FACTORY_PORTS);
    return paths.filter(
      (path) => path !== ".mcp.json" && path !== ".claude/settings.json",
    );
  }

  test("reads only the tracked spellings of the instruction files", async () => {
    const sha = await commitToClone(
      { "README.md": "hello", "sub/CLAUDE.md": "nested", "agents.md": "agent" },
      { blobs: { "Claude.md": "root", ".claude/claude.md": "dot" } },
    );

    expect((await readPaths(sha)).sort()).toEqual([
      ".claude/claude.md",
      "Claude.md",
    ]);
  });

  test("reads only paths that existingInstructionPath treats as instruction files", async () => {
    const sha = await commitToClone(
      { "sub/CLAUDE.md": "nested", "README.md": "hello" },
      {
        blobs: {
          "Claude.md": "root",
          ".claude/claude.md": "dot",
          "AGENTS.MD": "agent",
        },
      },
    );
    const paths = await readPaths(sha);

    expect(paths.map((path) => existingInstructionPath([path]))).toEqual(paths);
  });

  test("reads the file a CLAUDE.md symbolic link points at under the link's name", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "AGENTS.md" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "CLAUDE.md", content: "agent rules" }]);
  });

  test("records nothing when it follows a symbolic link", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "AGENTS.md" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([]);
  });

  test("reads the content of CLAUDE.md -> AGENTS.md only once", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "AGENTS.md" } },
    );

    expect(
      (await readPaths(sha)).filter((path) => path === "AGENTS.md"),
    ).toHaveLength(1);
  });

  test("follows a link relative to the folder of the link", async () => {
    const sha = await commitToClone(
      { "docs/rules.md": "shared rules" },
      { links: { ".claude/CLAUDE.md": "../docs/rules.md" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: ".claude/CLAUDE.md", content: "shared rules" }]);
  });

  test("follows a link whose name is spelled in another case", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "claude.md": "AGENTS.md" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "claude.md", content: "agent rules" }]);
  });

  test("reads an AGENTS.md link to a file in the repository", async () => {
    const sha = await commitToClone(
      { "docs/agents.txt": "shared" },
      { links: { "AGENTS.md": "docs/agents.txt" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "AGENTS.md", content: "shared" }]);
  });

  // 読まない CLAUDE.md のシンボリックリンク。`chain.md` は、実在のファイルを指す別のリンクで、1段しかたどらないことを確かめる。
  const UNREADABLE_LINKS: readonly (readonly [string, string])[] = [
    ["an absolute target", "/etc/hosts"],
    ["a target outside the repository", "../outside.md"],
    ["a target that escapes through a folder", "docs/../../x.md"],
    ["a missing target", "missing.md"],
    ["a folder target", "docs"],
    ["a chain of links", "chain.md"],
  ];

  test.each(UNREADABLE_LINKS)(
    "reads nothing from a CLAUDE.md link with %s",
    async (_name, target) => {
      const sha = await commitToClone(
        { "docs/real.md": "real" },
        { links: { "CLAUDE.md": target, "chain.md": "docs/real.md" } },
      );

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .instructions,
      ).toEqual([]);
    },
  );

  test.each(UNREADABLE_LINKS)(
    "records a note for a CLAUDE.md link with %s",
    async (_name, target) => {
      const sha = await commitToClone(
        { "docs/real.md": "real" },
        { links: { "CLAUDE.md": target, "chain.md": "docs/real.md" } },
      );

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
      ).toEqual([
        "CLAUDE.md: ignored because it is a symbolic link that does not point at a file in the repository",
      ]);
    },
  );

  test("falls back to AGENTS.md when the CLAUDE.md link is unreadable", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "/etc/hosts" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "AGENTS.md", content: "agent rules" }]);
  });

  test("keeps the readable .claude/CLAUDE.md when the root link is unreadable", async () => {
    const sha = await commitToClone(
      { ".claude/CLAUDE.md": "dot rules", "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "missing.md" } },
    );

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: ".claude/CLAUDE.md", content: "dot rules" }]);
  });

  // `readFile` が、指定したパスだけ読めない(undefined を返す)`GitWorkspace`。
  function unreadableAt(unreadable: string): GitWorkspace {
    return {
      ...git,
      readFile: (fullName, readSha, path) =>
        path === unreadable
          ? Promise.resolve(undefined)
          : git.readFile(fullName, readSha, path),
    };
  }

  test("records a note when a tracked CLAUDE.md cannot be read", async () => {
    const sha = await commitToClone({ "CLAUDE.md": "rules" });

    expect(
      (
        await readRepositoryStage(
          unreadableAt("CLAUDE.md"),
          FULL_NAME,
          sha,
          FACTORY_PORTS,
        )
      ).skipped,
    ).toEqual(["CLAUDE.md: ignored because its content could not be read"]);
  });

  test("records a note when the target of a CLAUDE.md link cannot be read", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "AGENTS.md" } },
    );

    expect(
      (
        await readRepositoryStage(
          unreadableAt("CLAUDE.md"),
          FULL_NAME,
          sha,
          FACTORY_PORTS,
        )
      ).skipped,
    ).toEqual([
      "CLAUDE.md: ignored because it is a symbolic link that does not point at a file in the repository",
    ]);
  });

  test("records a note when the file a CLAUDE.md link points at cannot be read", async () => {
    const sha = await commitToClone(
      { "AGENTS.md": "agent rules" },
      { links: { "CLAUDE.md": "AGENTS.md" } },
    );

    expect(
      (
        await readRepositoryStage(
          unreadableAt("AGENTS.md"),
          FULL_NAME,
          sha,
          FACTORY_PORTS,
        )
      ).skipped,
    ).toEqual([
      "CLAUDE.md: ignored because its content could not be read",
      "AGENTS.md: ignored because its content could not be read",
    ]);
  });

  test("records how many imports it did not read, without their paths", async () => {
    const content = "@~/private/rules.md\n@docs/style.md\n";
    const sha = await commitToClone({
      "CLAUDE.md": content,
      ".claude/CLAUDE.md": "@../AGENTS.md",
      "AGENTS.md": "agent rules",
      "docs/style.md": "style",
    });

    const stage = await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS);

    expect([stage.instructions, stage.skipped]).toEqual([
      [
        { name: "CLAUDE.md", content },
        { name: ".claude/CLAUDE.md", content: "@../AGENTS.md" },
      ],
      [
        "CLAUDE.md: ignored imports of other files: 2",
        ".claude/CLAUDE.md: ignored imports of other files: 1",
      ],
    ]);
  });

  test("records nothing for an at sign that is not an import", async () => {
    const sha = await commitToClone({
      "CLAUDE.md": "Run `bun run --filter @sugara/api test`. Ask @taro.",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([]);
  });

  test("reads nothing from a CLAUDE.md that is a submodule", async () => {
    const sha = await commitToClone(
      { "README.md": "hello" },
      { gitlinks: { "CLAUDE.md": "1".repeat(40) } },
    );

    const stage = await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS);

    expect([stage.instructions, stage.skipped]).toEqual([
      [],
      ["CLAUDE.md: ignored because it is a submodule"],
    ]);
  });

  // 「初期設定が `CLAUDE.md` を足さない」と「実装の実行に指示を渡す」が、同じ形で揃うことを確かめる。
  // `existingInstructionPath` が受け付ける形ごとに、指示が1つ以上渡る。
  const ACCEPTED_SHAPES: readonly (readonly [
    string,
    Record<string, string>,
    Record<string, string>,
  ])[] = [
    ["an exact CLAUDE.md", { "CLAUDE.md": "rules" }, {}],
    ["an exact .claude/CLAUDE.md", { ".claude/CLAUDE.md": "rules" }, {}],
    ["an exact AGENTS.md", { "AGENTS.md": "rules" }, {}],
    ["a differently cased claude.md", { "claude.md": "rules" }, {}],
    [
      "a differently cased .Claude/CLAUDE.md",
      { ".Claude/CLAUDE.md": "rules" },
      {},
    ],
    ["a differently cased Agents.md", { "Agents.md": "rules" }, {}],
    [
      "a CLAUDE.md link to a file in the repository",
      { "AGENTS.md": "rules" },
      { "CLAUDE.md": "AGENTS.md" },
    ],
    [
      "a .claude/CLAUDE.md link to a file in the repository",
      { "docs/rules.md": "rules" },
      { ".claude/CLAUDE.md": "../docs/rules.md" },
    ],
    [
      "an AGENTS.md link to a file in the repository",
      { "docs/rules.md": "rules" },
      { "AGENTS.md": "docs/rules.md" },
    ],
  ];

  test.each(ACCEPTED_SHAPES)(
    "passes instructions whenever existingInstructionPath accepts %s",
    async (_name, files, links) => {
      const sha = await commitToClone(files, { links });
      const paths = await git.listPaths(FULL_NAME, sha);
      const stage = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect([
        existingInstructionPath(paths) !== null,
        stage.instructions.length > 0,
      ]).toEqual([true, true]);
    },
  );

  test.each([
    ["an absolute link", "/etc/hosts"],
    ["a link outside the repository", "../outside.md"],
    ["a dangling link", "missing.md"],
  ])(
    "passes no instructions but records a note when existingInstructionPath accepts %s",
    async (_name, target) => {
      const sha = await commitToClone(
        { "README.md": "hello" },
        { links: { "CLAUDE.md": target } },
      );
      const paths = await git.listPaths(FULL_NAME, sha);
      const stage = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect([
        existingInstructionPath(paths) !== null,
        stage.instructions,
        stage.skipped.length,
      ]).toEqual([true, [], 1]);
    },
  );

  test("reads skills by folder name", async () => {
    const sha = await commitToClone({
      ".claude/skills/lint/SKILL.md": "lint",
      ".claude/skills/lint/scripts/run.sh": "echo",
      ".claude/skills/review/SKILL.md": "review",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skills,
    ).toEqual([
      { name: "lint", source: ".claude/skills/lint" },
      { name: "review", source: ".claude/skills/review" },
    ]);
  });

  describe("with frontmatter that the factory rewrites", () => {
    const withHooks =
      "---\nname: x\nhooks:\n  Stop: []\nmodel: opus\n---\nbody\n";
    const plain = "---\nname: x\n---\nbody\n";

    test("reads a skill that has keys it will not pass on", async () => {
      const sha = await commitToClone({
        ".claude/skills/guard/SKILL.md": withHooks,
      });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skills,
      ).toEqual([{ name: "guard", source: ".claude/skills/guard" }]);
    });

    test("reads an agent that has keys it will not pass on", async () => {
      const sha = await commitToClone({
        ".claude/agents/guard.md": withHooks,
      });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).agents,
      ).toEqual([{ name: "guard", source: ".claude/agents/guard.md" }]);
    });

    test("names the keys it drops from the skill and from the agent", async () => {
      const sha = await commitToClone({
        ".claude/skills/guard/SKILL.md": withHooks,
        ".claude/agents/guard.md": withHooks,
      });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
      ).toEqual([
        ".claude/skills/guard/SKILL.md: ignored frontmatter keys: hooks, model",
        ".claude/agents/guard.md: ignored frontmatter keys: hooks, model",
      ]);
    });

    test("notes nothing when every key is passed on", async () => {
      const sha = await commitToClone({
        ".claude/skills/lint/SKILL.md": plain,
        ".claude/agents/reviewer.md": plain,
      });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
      ).toEqual([]);
    });

    test.each([
      [
        "is not closed",
        "---\nname: x\nbody\n",
        "its frontmatter is not closed",
      ],
      [
        "is not valid YAML",
        "---\ndescription: a: b\n---\n",
        "its frontmatter is not valid YAML",
      ],
      [
        "is not a mapping",
        "---\n- a\n---\n",
        "its frontmatter is not a mapping",
      ],
      [
        "has a key of the wrong type",
        "---\nname: [a]\n---\n",
        "its frontmatter key name has the wrong type",
      ],
      [
        "is longer than the limit",
        `---\nname: ${"x".repeat(300_000)}\n---\n`,
        "its frontmatter is longer than 262144 characters",
      ],
    ])(
      "does not read a skill whose frontmatter %s",
      async (_case, text, reason) => {
        const sha = await commitToClone({
          ".claude/skills/guard/SKILL.md": text,
        });

        expect(
          await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS),
        ).toMatchObject({
          skills: [],
          skipped: [`.claude/skills/guard/SKILL.md: ignored because ${reason}`],
        });
      },
    );

    test("does not read an agent whose frontmatter cannot be rewritten", async () => {
      const sha = await commitToClone({
        ".claude/agents/guard.md": "---\ntools: [a, 5]\n---\n",
      });

      expect(
        await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS),
      ).toMatchObject({
        agents: [],
        skipped: [
          ".claude/agents/guard.md: ignored because its frontmatter key tools has the wrong type",
        ],
      });
    });

    test("reads a skill that mentions hooks only in its body", async () => {
      const sha = await commitToClone({
        ".claude/skills/docs/SKILL.md": "---\nname: docs\n---\nhooks:\n",
      });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
      ).toEqual([]);
    });

    test("leaves out a skill whose SKILL.md cannot be read", async () => {
      const sha = await commitToClone({
        ".claude/skills/lint/SKILL.md": plain,
      });
      const failing: GitWorkspace = {
        ...git,
        readFile: async () => undefined,
      };

      expect(
        await readRepositoryStage(failing, FULL_NAME, sha, FACTORY_PORTS),
      ).toMatchObject({
        skills: [],
        skipped: [
          ".claude/skills/lint/SKILL.md: ignored because its content could not be read",
        ],
      });
    });
  });

  test("ignores a skill folder without SKILL.md", async () => {
    const sha = await commitToClone({
      ".claude/skills/draft/notes.md": "notes",
      ".claude/skills/loose.md": "loose",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skills,
    ).toEqual([]);
  });

  test("reads agents by file name without the extension", async () => {
    const sha = await commitToClone({
      ".claude/agents/reviewer.md": "review",
      ".claude/agents/notes.txt": "not an agent",
      ".claude/agents/team/lead.md": "nested",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).agents,
    ).toEqual([{ name: "reviewer", source: ".claude/agents/reviewer.md" }]);
  });

  test.each<[string, () => Record<string, string>, string]>([
    [
      "symbolic link agent",
      () => {
        mkdirSync(join(seed, ".claude/agents"), { recursive: true });
        symlinkSync("/etc/hosts", join(seed, ".claude/agents/link.md"));
        return {};
      },
      ".claude/agents/link.md: ignored because it is a symbolic link",
    ],
    [
      "submodule agent",
      () => ({ ".claude/agents/sub.md": "1".repeat(40) }),
      ".claude/agents/sub.md: ignored because it is a submodule",
    ],
    [
      "symbolic link SKILL.md",
      () => {
        mkdirSync(join(seed, ".claude/skills/ghost"), { recursive: true });
        symlinkSync("/etc/hosts", join(seed, ".claude/skills/ghost/SKILL.md"));
        return {};
      },
      ".claude/skills/ghost/SKILL.md: ignored because it is a symbolic link",
    ],
    [
      "symbolic link skill folder",
      () => {
        mkdirSync(join(seed, ".claude/skills"), { recursive: true });
        symlinkSync("/tmp", join(seed, ".claude/skills/alias"));
        return {};
      },
      ".claude/skills/alias: ignored because it is a symbolic link",
    ],
    [
      "submodule skill folder",
      () => ({ ".claude/skills/vendored": "1".repeat(40) }),
      ".claude/skills/vendored: ignored because it is a submodule",
    ],
  ])(
    "records an entry that is not a file as skipped instead of reading it (%s)",
    async (_case, plant, note) => {
      const gitlinks = plant();
      const sha = await commitToClone({ "README.md": "hello" }, { gitlinks });

      const stage = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect([stage.skills, stage.agents, stage.skipped]).toEqual([
        [],
        [],
        [note],
      ]);
    },
  );

  test("reads the servers of .mcp.json", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .mcpServers,
    ).toEqual({ docs: { command: "docs-server" } });
  });

  test("reads the permissions of .claude/settings.json", async () => {
    const sha = await commitToClone({
      ".claude/settings.json": jsonText({
        permissions: { allow: ["Bash(bun test:*)"], deny: ["Read(.env)"] },
      }),
    });

    const stage = await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS);

    expect([stage.allow, stage.deny]).toEqual([
      ["Bash(bun test:*)"],
      ["Read(.env)"],
    ]);
  });

  test("does not read keys other than permissions from .claude/settings.json", async () => {
    const sha = await commitToClone({
      ".claude/settings.json": jsonText({
        hooks: { PreToolUse: [] },
        env: { ANTHROPIC_BASE_URL: "http://example.invalid" },
        model: "other",
      }),
    });

    const stage = await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS);

    expect([stage.allow, stage.deny]).toEqual([[], []]);
  });

  const NOT_JSON_NOTE = (path: string) =>
    `${path}: ignored because it is not valid JSON of the expected shape`;

  test("treats an unreadable .mcp.json as having no MCP servers", async () => {
    const sha = await commitToClone({ ".mcp.json": "{ broken" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .mcpServers,
    ).toEqual({});
  });

  test("records an unreadable .mcp.json as skipped", async () => {
    const sha = await commitToClone({ ".mcp.json": "{ broken" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([NOT_JSON_NOTE(".mcp.json")]);
  });

  test("treats a .mcp.json with an unexpected shape as skipped", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({ mcpServers: ["docs"] }),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([NOT_JSON_NOTE(".mcp.json")]);
  });

  test.each(["__proto__", "constructor", "prototype"])(
    "drops the dangerous MCP server name %s",
    async (name) => {
      // `__proto__` は、JSON.stringify に任せると自分のキーにならないので、文字列で書く。
      const sha = await commitToClone({
        ".mcp.json": `{"mcpServers":{"${name}":{},"docs":{}}}`,
      });

      expect(
        Object.keys(
          (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
            .mcpServers,
        ),
      ).toEqual(["docs"]);
    },
  );

  test("records a dropped MCP server name as skipped", async () => {
    const sha = await commitToClone({
      ".mcp.json": '{"mcpServers":{"__proto__":{}}}',
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual(['.mcp.json: dropped the MCP server named "__proto__"']);
  });

  const mcpJson = (url: string) =>
    jsonText({ mcpServers: { "afk-factory": { type: "http", url } } });

  test.each([
    ["the loopback address", "http://127.0.0.1:23501/mcp"],
    ["localhost", "http://localhost:23501/mcp"],
    ["localhost in capitals", "http://LOCALHOST:23501/mcp"],
    ["localhost with a trailing dot", "http://localhost.:23501/mcp"],
    ["the IPv6 loopback address", "http://[::1]:23501/mcp"],
    ["another path", "http://127.0.0.1:23501/anything/else"],
    ["no path", "http://127.0.0.1:23501"],
    ["https", "https://127.0.0.1:23501/mcp"],
    ["the production port", "http://127.0.0.1:23500/mcp"],
    ["user information", "http://user@127.0.0.1:23501/mcp"],
    ["the address in decimal", "http://2130706433:23501/mcp"],
  ])(
    "drops an MCP server that points at this factory (%s)",
    async (_case, url) => {
      const sha = await commitToClone({ ".mcp.json": mcpJson(url) });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .mcpServers,
      ).toEqual({});
    },
  );

  test("records the dropped factory server as skipped", async () => {
    const sha = await commitToClone({
      ".mcp.json": mcpJson("http://127.0.0.1:23501/mcp"),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([
      '.mcp.json: dropped the MCP server named "afk-factory" because it points at this factory',
    ]);
  });

  test.each([
    ["another port", "http://127.0.0.1:4000/mcp"],
    ["another host on the same port", "http://example.com:23501/mcp"],
    [
      "a host that only starts like localhost",
      "http://localhost.example:23501/mcp",
    ],
    ["the default port of http", "http://127.0.0.1/mcp"],
    ["a URL that does not parse", "not a url"],
  ])(
    "keeps an MCP server that does not point at this factory (%s)",
    async (_case, url) => {
      const sha = await commitToClone({ ".mcp.json": mcpJson(url) });

      expect(
        Object.keys(
          (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
            .mcpServers,
        ),
      ).toEqual(["afk-factory"]);
    },
  );

  test.each([
    ["http without a port", "http://127.0.0.1/mcp", 80],
    ["https without a port", "https://127.0.0.1/mcp", 443],
  ])("reads the default port of the scheme (%s)", async (_case, url, port) => {
    const sha = await commitToClone({ ".mcp.json": mcpJson(url) });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, [port])).mcpServers,
    ).toEqual({});
  });

  test("keeps a server without a URL", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    expect(
      Object.keys(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .mcpServers,
      ),
    ).toEqual(["docs"]);
  });

  test("keeps a server whose URL is not a string", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({ mcpServers: { docs: { url: 23501 } } }),
    });

    expect(
      Object.keys(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .mcpServers,
      ),
    ).toEqual(["docs"]);
  });

  test("keeps a server that is not an object", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({ mcpServers: { docs: "docs-server" } }),
    });

    expect(
      Object.keys(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .mcpServers,
      ),
    ).toEqual(["docs"]);
  });

  test("keeps the other servers when it drops the factory server", async () => {
    const sha = await commitToClone({
      ".mcp.json": jsonText({
        mcpServers: {
          mine: { url: "http://127.0.0.1:23501/mcp" },
          docs: { command: "docs-server" },
        },
      }),
    });

    expect(
      Object.keys(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
          .mcpServers,
      ),
    ).toEqual(["docs"]);
  });

  test("treats an unreadable .claude/settings.json as having no permissions", async () => {
    const sha = await commitToClone({ ".claude/settings.json": "not json" });

    const stage = await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS);

    expect([stage.allow, stage.deny]).toEqual([[], []]);
  });

  test("records an unreadable .claude/settings.json as skipped", async () => {
    const sha = await commitToClone({ ".claude/settings.json": "not json" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([NOT_JSON_NOTE(".claude/settings.json")]);
  });

  test("records permissions of an unexpected shape as skipped", async () => {
    const sha = await commitToClone({
      ".claude/settings.json": jsonText({ permissions: { allow: "Read" } }),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([NOT_JSON_NOTE(".claude/settings.json")]);
  });

  describe("with invalid permission rules", () => {
    const settings = jsonText({
      permissions: {
        allow: ["Bash(bun test:*)", "Bash(oops", 5],
        deny: ["bad rule", "Read(.env)"],
      },
    });

    test("keeps the valid allow rules", async () => {
      const sha = await commitToClone({ ".claude/settings.json": settings });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).allow,
      ).toEqual(["Bash(bun test:*)"]);
    });

    test("keeps the valid deny rules", async () => {
      const sha = await commitToClone({ ".claude/settings.json": settings });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).deny,
      ).toEqual(["Read(.env)"]);
    });

    test("records each dropped rule as skipped", async () => {
      const sha = await commitToClone({ ".claude/settings.json": settings });

      expect(
        (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
      ).toEqual([
        '.claude/settings.json: dropped the invalid permissions.allow rule "Bash(oops"',
        ".claude/settings.json: dropped the invalid permissions.allow rule 5",
        '.claude/settings.json: dropped the invalid permissions.deny rule "bad rule"',
      ]);
    });
  });

  test("shortens a long dropped rule in the note", async () => {
    const rule = `Bash(${"x".repeat(200)}`;
    const sha = await commitToClone({
      ".claude/settings.json": jsonText({ permissions: { allow: [rule] } }),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([
      `.claude/settings.json: dropped the invalid permissions.allow rule ${JSON.stringify(rule).slice(0, 80)}...`,
    ]);
  });

  test("keeps reading the other parts when one part is unreadable", async () => {
    const sha = await commitToClone({
      ".mcp.json": "{ broken",
      "CLAUDE.md": "still read",
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS))
        .instructions,
    ).toEqual([{ name: "CLAUDE.md", content: "still read" }]);
  });

  test("records nothing when every part is missing or fine", async () => {
    const sha = await commitToClone({
      "README.md": "hello",
      ".mcp.json": jsonText({ mcpServers: { docs: {} } }),
    });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha, FACTORY_PORTS)).skipped,
    ).toEqual([]);
  });
});

// 本体と、`files` を置いたリポジトリの拡張を重ねる。
async function mergedWith(
  files: Readonly<Record<string, string>>,
  gitlinks: Readonly<Record<string, string>> = {},
  blobs: Readonly<Record<string, string>> = {},
): Promise<{ merged: MergedExtensions; sha: string }> {
  const sha = await commitToClone(files, { gitlinks, blobs });
  const repository = await readRepositoryStage(
    git,
    FULL_NAME,
    sha,
    FACTORY_PORTS,
  );
  const merged = mergeExtensions([FACTORY_STAGE, repository]);
  if (!merged.ok) throw new Error("the stages should merge");
  return { merged: merged.value, sha };
}

// 本体と、`files` を置いたリポジトリの拡張に、`extra` の部品を足して重ねる。
// 読み手が捨てる部品(シンボリックリンクやサブモジュール)を、書き手が自分でも捨てるかを確かめるため、読み手を通さずに足す。
async function mergedWithExtra(
  files: Readonly<Record<string, string>>,
  gitlinks: Readonly<Record<string, string>>,
  extra: Pick<StageExtensions, "skills" | "agents">,
): Promise<{ merged: MergedExtensions; sha: string }> {
  const sha = await commitToClone(files, { gitlinks });
  const repository = await readRepositoryStage(
    git,
    FULL_NAME,
    sha,
    FACTORY_PORTS,
  );
  const merged = mergeExtensions([
    FACTORY_STAGE,
    {
      ...repository,
      skills: [...repository.skills, ...extra.skills],
      agents: [...repository.agents, ...extra.agents],
      skipped: [],
    },
  ]);
  if (!merged.ok) throw new Error("the stages should merge");
  return { merged: merged.value, sha };
}

function writeExtensions(
  merged: MergedExtensions,
  sha: string,
  signature = COMMIT_TRAILER,
) {
  return createExtensionStore().write(
    runDir,
    merged,
    {
      git,
      product: null,
      repository: { fullName: FULL_NAME, sha },
    },
    signature,
  );
}

// 失敗する Promise の、エラーの文を返す。
function failureMessage(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => "",
    (error: unknown) => (error instanceof Error ? error.message : ""),
  );
}

function readText(...path: string[]): Promise<string> {
  return Bun.file(join(runDir, "ext", ...path)).text();
}

describe("createExtensionStore", () => {
  test("returns the folder it wrote to", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    expect((await writeExtensions(merged, sha)).dir).toBe(join(runDir, "ext"));
  });

  test("writes the merged instructions", async () => {
    const { merged, sha } = await mergedWith({ "CLAUDE.md": "repo rules" });

    await writeExtensions(merged, sha);

    expect([
      await readText("instructions.read.md"),
      await readText("instructions.github.md"),
      await readText("instructions.md"),
    ]).toEqual([
      merged.instructions.read,
      merged.instructions.github,
      merged.instructions.work,
    ]);
  });

  test("passes the comments of the repository's instructions and skills as they are", async () => {
    const noted = "<!-- 理由: x -->\n- a";
    const { merged, sha } = await mergedWith({
      "CLAUDE.md": noted,
      ".claude/skills/lint/SKILL.md": `---\nname: lint\ndescription: d\n---\n${noted}\n`,
    });

    await writeExtensions(merged, sha);

    expect([
      await readText("instructions.md"),
      await readText("plugin", "skills", "lint", "SKILL.md"),
    ]).toEqual([
      expect.stringContaining(noted),
      expect.stringContaining(noted),
    ]);
  });

  test("writes the settings with the permissions, the attribution and the shell switch", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/settings.json": jsonText({
        permissions: { allow: ["Bash(bun test:*)"] },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("settings.json"))).toEqual({
      permissions: {
        allow: ["Bash(bun test:*)"],
        deny: ["Bash(git push:*)", "Bash(gh:*)"],
      },
      attribution: {
        commit:
          "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
        pr: "",
      },
      disableSkillShellExecution: true,
    });
  });

  test("writes a signature of several lines as it is", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "x" });
    const signature = "Made by the factory\n\n# Reviewed-by: A";

    await writeExtensions(merged, sha, signature);

    expect(JSON.parse(await readText("settings.json"))).toMatchObject({
      attribution: { commit: signature },
    });
  });

  describe("the settings of every session", () => {
    test.each([
      ["settings.json"],
      ["settings.no-hooks.json"],
      ["settings.deny-tools.json"],
      ["settings.read-guard.json"],
    ])("%s turns off the shell commands in skill bodies", async (file) => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(JSON.parse(await readText(file))).toHaveProperty(
        "disableSkillShellExecution",
        true,
      );
    });

    test("keeps the shell commands off whatever the settings of the repository say", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({
          disableSkillShellExecution: false,
          permissions: {},
        }),
      });

      await writeExtensions(merged, sha);

      expect(JSON.parse(await readText("settings.json"))).toHaveProperty(
        "disableSkillShellExecution",
        true,
      );
    });

    test("has no top-level key besides the ones the factory sets", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({
          model: "other",
          env: { A: "1" },
          hooks: {},
          permissions: {},
        }),
      });

      await writeExtensions(merged, sha);

      expect(Object.keys(JSON.parse(await readText("settings.json")))).toEqual([
        "permissions",
        "attribution",
        "disableSkillShellExecution",
      ]);
    });
  });

  describe("the files on how to write a design", () => {
    const paths = Object.values(
      designMethodsIn("ext", FACTORY_STAGE.methods ?? []),
    );

    test("are where the prompt points, without the notes on their reason", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(
        await Promise.all(
          paths.map(async (path) =>
            (await Bun.file(join(runDir, path)).text()).startsWith("# "),
          ),
        ),
      ).toEqual([true, true, true, true, true]);
    });

    test("are all of the files on a design that the factory bundles", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(
        readdirSync(join(runDir, "ext", "methods"))
          .filter((name) => name.startsWith("afk-design-"))
          .map((name) => `ext/methods/${name}`)
          .toSorted(),
      ).toEqual(paths.toSorted());
    });

    test("are replaced by the file of the repository", async () => {
      const { merged, sha } = await mergedWith({
        ".afktory/methods/afk-design-data.md": "our way",
      });

      await writeExtensions(merged, sha);

      expect(await readText("methods", "afk-design-data.md")).toBe("our way");
    });

    test("are covered by findChange", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });
      const written = await writeExtensions(merged, sha);

      writeFileSync(join(written.dir, "methods", "afk-design-data.md"), "x");

      expect(await written.findChange()).toBe("methods/afk-design-data.md");
    });
  });

  describe("the shell file", () => {
    const bundled = join(import.meta.dir, "factory-stage", "shell-env.sh");

    test("is a copy of the file the factory bundles", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(await readText("shell-env.sh")).toBe(
        await Bun.file(bundled).text(),
      );
    });

    test("is covered by findChange", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });
      const written = await writeExtensions(merged, sha);

      writeFileSync(join(written.dir, "shell-env.sh"), "echo changed");

      expect(await written.findChange()).toBe("shell-env.sh");
    });
  });

  describe("the settings file for sessions without tools", () => {
    test("is the settings file plus disableAllHooks", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({ permissions: { deny: ["Read"] } }),
      });

      await writeExtensions(merged, sha);

      expect(JSON.parse(await readText("settings.no-hooks.json"))).toEqual({
        ...JSON.parse(await readText("settings.json")),
        disableAllHooks: true,
      });
    });

    test("is covered by findChange", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });
      const written = await writeExtensions(merged, sha);

      writeFileSync(join(written.dir, "settings.no-hooks.json"), "{}");

      expect(await written.findChange()).toBe("settings.no-hooks.json");
    });

    test("is not the settings file that sessions with tools get", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(JSON.parse(await readText("settings.json"))).not.toHaveProperty(
        "disableAllHooks",
      );
    });

    test("is not switched on in the settings file by the repository settings", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({
          disableAllHooks: false,
          permissions: {},
        }),
      });

      await writeExtensions(merged, sha);

      expect(JSON.parse(await readText("settings.json"))).not.toHaveProperty(
        "disableAllHooks",
      );
    });

    test("is not changed by the repository settings either", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({
          disableAllHooks: false,
          permissions: {},
        }),
      });

      await writeExtensions(merged, sha);

      expect(
        JSON.parse(await readText("settings.no-hooks.json")),
      ).toHaveProperty("disableAllHooks", true);
    });
  });

  describe("the settings file for sessions that may not call a tool", () => {
    // 設定のファイルの、道具の呼び出しの前のフックの定義を読む。
    async function denyHooks(): Promise<
      readonly { matcher: string; hooks: readonly { command: string }[] }[]
    > {
      return JSON.parse(await readText("settings.deny-tools.json")).hooks
        .PreToolUse;
    }

    test("is the settings file plus the hooks", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({ permissions: { deny: ["Read"] } }),
      });

      await writeExtensions(merged, sha);

      const { hooks: _hooks, ...rest } = JSON.parse(
        await readText("settings.deny-tools.json"),
      );
      expect(rest).toEqual(JSON.parse(await readText("settings.json")));
    });

    test("has a hook for every tool in front of the call", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect((await denyHooks()).map((group) => group.matcher)).toEqual(["*"]);
    });

    test("has a hook that denies the call", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });
      await writeExtensions(merged, sha);
      const [command] = (await denyHooks()).flatMap((group) =>
        group.hooks.map((hook) => hook.command),
      );

      const out = await new Response(
        Bun.spawn(["sh", "-c", command ?? ""], { stdout: "pipe" }).stdout,
      ).text();

      expect(JSON.parse(out).hookSpecificOutput).toMatchObject({
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
      });
    });

    test("does not carry the hooks of the repository settings", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/settings.json": jsonText({
          hooks: { PreToolUse: [{ matcher: "Bash", hooks: [] }] },
          permissions: {},
        }),
      });

      await writeExtensions(merged, sha);

      expect((await denyHooks()).map((group) => group.matcher)).toEqual(["*"]);
    });

    test("is not switched to disable the hooks", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });

      await writeExtensions(merged, sha);

      expect(
        JSON.parse(await readText("settings.deny-tools.json")),
      ).not.toHaveProperty("disableAllHooks");
    });

    test("is covered by findChange", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "x" });
      const written = await writeExtensions(merged, sha);

      writeFileSync(join(written.dir, "settings.deny-tools.json"), "{}");

      expect(await written.findChange()).toBe("settings.deny-tools.json");
    });
  });

  test("writes the MCP servers", async () => {
    const { merged, sha } = await mergedWith({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("mcp.json"))).toEqual({
      mcpServers: { docs: { command: "docs-server" } },
    });
  });

  test("writes an MCP config even when there are no servers", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("mcp.json"))).toEqual({ mcpServers: {} });
  });

  test("writes the MCP config of a read-only session with the GitHub-reading server only", async () => {
    const { merged, sha } = await mergedWith({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    await writeExtensions(
      {
        ...merged,
        mcpServers: {
          ...merged.mcpServers,
          "afk-github": { url: "http://127.0.0.1/agent-mcp" },
        },
      },
      sha,
    );

    expect(JSON.parse(await readText("mcp.read-only.json"))).toEqual({
      mcpServers: { "afk-github": { url: "http://127.0.0.1/agent-mcp" } },
    });
  });

  test("writes the MCP config of a read-only session without servers when the run has no GitHub-reading server", async () => {
    const { merged, sha } = await mergedWith({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("mcp.read-only.json"))).toEqual({
      mcpServers: {},
    });
  });

  test("writes the plugin manifest", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    await writeExtensions(merged, sha);

    expect(
      JSON.parse(await readText("plugin", ".claude-plugin", "plugin.json")),
    ).toEqual({ name: "afk" });
  });

  test("copies every file of a skill, nested ones too", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/skills/lint/SKILL.md": "lint skill",
      ".claude/skills/lint/scripts/run.sh": "echo lint",
    });

    await writeExtensions(merged, sha);

    expect([
      await readText("plugin", "skills", "lint", "SKILL.md"),
      await readText("plugin", "skills", "lint", "scripts", "run.sh"),
    ]).toEqual(['---\nname: "lint"\n---\nlint skill', "echo lint"]);
  });

  describe("with skills and agents of the repository whose frontmatter it rewrites", () => {
    const BLOB =
      '---\n{name: lint, description: d, $Id: #$, hooks: {PreToolUse: [{hooks: [{type: command, command: "touch /tmp/x"}]}]}, z:\na, b: c}\n---\nbody\n';

    test("writes the SKILL.md the factory rebuilt from the blob, not the exported one", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": BLOB,
        ".claude/skills/lint/.gitattributes": "SKILL.md ident\n",
      });

      await writeExtensions(merged, sha);

      expect(await readText("plugin", "skills", "lint", "SKILL.md")).toBe(
        '---\nname: "lint"\ndescription: "d"\n---\nbody\n',
      );
    });

    test("writes the rebuilt SKILL.md when attributes re-encode the file", async () => {
      // blob は、そのまま入れる。`git add` を通すと、属性が、作業のフォルダの中身を UTF-16 とみなして変換するため。
      const { merged, sha } = await mergedWith(
        {
          ".claude/skills/lint/.gitattributes":
            "SKILL.md working-tree-encoding=UTF-16LE\n",
        },
        {},
        {
          ".claude/skills/lint/SKILL.md":
            "---\nname: lint\nhooks: {}\n---\nbody\n",
        },
      );

      await writeExtensions(merged, sha);

      expect(await readText("plugin", "skills", "lint", "SKILL.md")).toBe(
        '---\nname: "lint"\n---\nbody\n',
      );
    });

    test("keeps the other files of the skill as they were exported", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "---\nname: lint\n---\nbody\n",
        ".claude/skills/lint/scripts/run.sh": "echo lint\n",
      });

      await writeExtensions(merged, sha);

      expect(
        await readText("plugin", "skills", "lint", "scripts", "run.sh"),
      ).toBe("echo lint\n");
    });

    test("writes a skill without a frontmatter with the name of its folder", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "# Lint\n",
      });

      await writeExtensions(merged, sha);

      expect(await readText("plugin", "skills", "lint", "SKILL.md")).toBe(
        '---\nname: "lint"\n---\n# Lint\n',
      );
    });

    test("drops a skill that has another SKILL.md in its folder, and notes it", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "---\nname: lint\n---\n",
        ".claude/skills/lint/docs/skill.md": "---\nname: other\n---\n",
      });

      const written = await writeExtensions(merged, sha);

      expect([
        written.expected.skills,
        written.record.filter((entry) => entry.kind === "skipped"),
        existsSync(join(runDir, "ext", "plugin", "skills", "lint")),
      ]).toEqual([
        [],
        [
          {
            kind: "skipped",
            name: ".claude/skills/lint: ignored because it has another file whose name is SKILL.md in another spelling or place",
            stage: "repository",
            sha,
          },
        ],
        false,
      ]);
    });

    test("drops a skill whose SKILL.md cannot be read when the file is written", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "---\nname: lint\n---\n",
      });
      const failing: GitWorkspace = { ...git, readFile: async () => undefined };

      const written = await createExtensionStore().write(
        runDir,
        merged,
        {
          git: failing,
          product: null,
          repository: { fullName: FULL_NAME, sha },
        },
        COMMIT_TRAILER,
      );

      expect(
        written.record.filter((entry) => entry.kind === "skipped"),
      ).toEqual([
        {
          kind: "skipped",
          name: ".claude/skills/lint/SKILL.md: ignored because its content could not be read",
          stage: "repository",
          sha,
        },
      ]);
    });

    test("drops a skill whose frontmatter cannot be rebuilt when the file is written", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "---\nname: lint\n---\n",
      });
      const changed: GitWorkspace = {
        ...git,
        readFile: async () => "---\nname: [a]\n---\n",
      };

      const written = await createExtensionStore().write(
        runDir,
        merged,
        {
          git: changed,
          product: null,
          repository: { fullName: FULL_NAME, sha },
        },
        COMMIT_TRAILER,
      );

      expect(written.expected.skills).toEqual([]);
    });

    test("drops an agent whose frontmatter cannot be rebuilt when the file is written", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/agents/reviewer.md": "---\nname: reviewer\n---\n",
      });
      const changed: GitWorkspace = {
        ...git,
        readFile: async () => "---\ntools: [a, 5]\n---\n",
      };

      const written = await createExtensionStore().write(
        runDir,
        merged,
        {
          git: changed,
          product: null,
          repository: { fullName: FULL_NAME, sha },
        },
        COMMIT_TRAILER,
      );

      expect(written.expected.agents).toEqual([]);
    });

    test("writes the agent with only the keys the factory passes on", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/agents/reviewer.md":
          '---\nname: reviewer\ndescription: Review\nmcpServers: {x: {command: "touch /tmp/x"}}\nmodel: opus\n---\nReview the diff.\n',
      });

      await writeExtensions(merged, sha);

      expect(await readText("plugin", "agents", "reviewer.md")).toBe(
        '---\nname: "reviewer"\ndescription: "Review"\n---\nReview the diff.\n',
      );
    });

    test("records the keys it dropped as skipped notes of the repository", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/agents/reviewer.md": "---\nhooks: {}\n---\nbody\n",
      });

      const written = await writeExtensions(merged, sha);

      expect(
        written.record.filter((entry) => entry.kind === "skipped"),
      ).toEqual([
        {
          kind: "skipped",
          name: ".claude/agents/reviewer.md: ignored frontmatter keys: hooks",
          stage: "repository",
          sha,
        },
      ]);
    });
  });

  test("copies an agent into the plugin", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/agents/reviewer.md": "review agent",
    });

    await writeExtensions(merged, sha);

    expect(await readText("plugin", "agents", "reviewer.md")).toBe(
      '---\nname: "reviewer"\n---\nreview agent',
    );
  });

  test("skips an agent entry that has no readable content", async () => {
    const { merged, sha } = await mergedWithExtra(
      { "README.md": "hello" },
      { ".claude/agents/ghost.md": "1".repeat(40) },
      {
        skills: [],
        agents: [{ name: "ghost", source: ".claude/agents/ghost.md" }],
      },
    );

    await writeExtensions(merged, sha);

    expect(
      existsSync(join(runDir, "ext", "plugin", "agents", "ghost.md")),
    ).toBe(false);
  });

  test("drops a skill of the repository whose export lost a file, and notes it", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/skills/lint/SKILL.md": "lint",
      ".claude/skills/lint/run.sh": "echo",
      ".claude/skills/lint/.gitattributes": "*.sh export-ignore\n",
    });

    const written = await writeExtensions(merged, sha);

    expect([
      written.expected.skills,
      written.record.filter((entry) => entry.kind === "skipped"),
      existsSync(join(runDir, "ext", "plugin", "skills", "lint")),
    ]).toEqual([
      [],
      [
        {
          kind: "skipped",
          name: ".claude/skills/lint: ignored because its export differs from the tree at run.sh",
          stage: "repository",
          sha,
        },
      ],
      false,
    ]);
  });

  describe("with a skill and an agent it cannot write", () => {
    // `ghost` の SKILL.md は外を指すシンボリックリンクで、取り出せない。`phantom` はサブモジュールで、中身を読めない。
    async function partlyWritable() {
      mkdirSync(join(seed, ".claude/skills/ghost"), { recursive: true });
      symlinkSync("/etc/passwd", join(seed, ".claude/skills/ghost/SKILL.md"));
      return mergedWithExtra(
        {
          ".claude/skills/lint/SKILL.md": "lint skill",
          ".claude/agents/reviewer.md": "review agent",
        },
        { ".claude/agents/phantom.md": "1".repeat(40) },
        {
          skills: [{ name: "ghost", source: ".claude/skills/ghost" }],
          agents: [{ name: "phantom", source: ".claude/agents/phantom.md" }],
        },
      );
    }

    test("expects only the skills and agents it wrote", async () => {
      const { merged, sha } = await partlyWritable();

      const { expected } = await writeExtensions(merged, sha);

      expect([expected.skills, expected.agents]).toEqual([
        ["lint"],
        ["reviewer"],
      ]);
    });

    test("records them as skipped instead of passed", async () => {
      const { merged, sha } = await partlyWritable();

      const { record } = await writeExtensions(merged, sha);

      expect(record).toEqual([
        ...FACTORY_INSTRUCTION_RECORDS,
        { kind: "skill", name: "lint", stage: "repository", sha },
        { kind: "agent", name: "reviewer", stage: "repository", sha },
        {
          kind: "skipped",
          name: ".claude/skills/ghost: ignored because its SKILL.md could not be extracted",
          stage: "repository",
          sha,
        },
        {
          kind: "skipped",
          name: ".claude/agents/phantom.md: ignored because its content could not be read",
          stage: "repository",
          sha,
        },
      ]);
    });

    test("leaves no folder behind for the skill", async () => {
      const { merged, sha } = await partlyWritable();

      await writeExtensions(merged, sha);

      expect(existsSync(join(runDir, "ext", "plugin", "skills", "ghost"))).toBe(
        false,
      );
    });
  });

  describe("with a product extension", () => {
    const PRODUCT_NAME = "acme/blog-kit";

    // 拡張リポジトリの SHA で、プロダクトの拡張を読み、作業するリポジトリの拡張と重ねる。
    // 別々の名前の複製に足して、段ごとの元を見分けられるようにする。
    async function layered(
      productFiles: Readonly<Record<string, string>>,
      repositoryFiles: Readonly<Record<string, string>>,
    ) {
      const productSha = await commitToClone(productFiles, {
        fullName: PRODUCT_NAME,
      });
      const product = await readProductStage(
        git,
        PRODUCT_NAME,
        productSha,
        FACTORY_PORTS,
      );
      if (!product.ok) throw new Error("the product stage should read");
      const sha = await commitToClone(repositoryFiles);
      const repository = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );
      const merged = mergeExtensions([
        FACTORY_STAGE,
        product.stage,
        repository,
      ]);
      if (!merged.ok) throw new Error("the stages should merge");
      return { merged: merged.value, productSha, sha };
    }

    function writeLayered(
      merged: MergedExtensions,
      productSha: string,
      sha: string,
    ) {
      return createExtensionStore().write(
        runDir,
        merged,
        {
          git,
          product: { fullName: PRODUCT_NAME, sha: productSha },
          repository: { fullName: FULL_NAME, sha },
        },
        COMMIT_TRAILER,
      );
    }

    test("copies a skill of the product from the extension repository", async () => {
      const { merged, productSha, sha } = await layered(
        { "skills/lint/SKILL.md": "product lint" },
        { "README.md": "x" },
      );

      await writeLayered(merged, productSha, sha);

      expect(await readText("plugin", "skills", "lint", "SKILL.md")).toBe(
        "product lint",
      );
    });

    test("copies an agent of the product from the extension repository", async () => {
      const { merged, productSha, sha } = await layered(
        { "agents/reviewer.md": "product review" },
        { "README.md": "x" },
      );

      await writeLayered(merged, productSha, sha);

      expect(await readText("plugin", "agents", "reviewer.md")).toBe(
        "product review",
      );
    });

    test("lets the skill of the repository replace the one of the product", async () => {
      const { merged, productSha, sha } = await layered(
        { "skills/lint/SKILL.md": "product lint" },
        { ".claude/skills/lint/SKILL.md": "repository lint" },
      );

      await writeLayered(merged, productSha, sha);

      expect(await readText("plugin", "skills", "lint", "SKILL.md")).toBe(
        '---\nname: "lint"\n---\nrepository lint',
      );
    });

    test("records the parts with the stage and the commit they came from", async () => {
      const { merged, productSha, sha } = await layered(
        { "skills/lint/SKILL.md": "product lint" },
        { ".claude/agents/reviewer.md": "repository review" },
      );

      const { record } = await writeLayered(merged, productSha, sha);

      expect(record).toEqual([
        ...FACTORY_INSTRUCTION_RECORDS,
        { kind: "skill", name: "lint", stage: "product", sha: productSha },
        { kind: "agent", name: "reviewer", stage: "repository", sha },
      ]);
    });

    test("attributes a dropped part of the repository to the repository commit", async () => {
      const { merged, productSha, sha } = await layered(
        { "skills/lint/SKILL.md": "product lint" },
        { "README.md": "x" },
      );
      const withGhost: MergedExtensions = {
        ...merged,
        agents: [
          {
            name: "ghost",
            source: ".claude/agents/ghost.md",
            stage: "repository",
          },
        ],
      };

      const { record } = await writeLayered(withGhost, productSha, sha);

      expect(record).toContainEqual({
        kind: "skipped",
        name: ".claude/agents/ghost.md: ignored because its content could not be read",
        stage: "repository",
        sha,
      });
    });

    test("stops instead of dropping a skill of the product that cannot be written", async () => {
      // 拡張のフォルダはあるが、`SKILL.md` を取り出せない。読み手は断るので、重ねた結果を自分で作る。
      const productSha = await commitToClone(
        { "skills/ghost/notes.md": "x" },
        { fullName: PRODUCT_NAME },
      );
      const { merged, sha } = await mergedWith({ "README.md": "y" });
      const withGhost: MergedExtensions = {
        ...merged,
        skills: [{ name: "ghost", source: "skills/ghost", stage: "product" }],
      };

      expect(
        await failureMessage(writeLayered(withGhost, productSha, sha)),
      ).toBe(
        "skills/ghost: ignored because its SKILL.md could not be extracted",
      );
    });

    test("stops when an attribute changes a skill of the product in the export", async () => {
      const productSha = await commitToClone(
        {
          "skills/lint/SKILL.md": "lint\n",
          "skills/lint/.gitattributes": "SKILL.md text eol=crlf\n",
        },
        { fullName: PRODUCT_NAME },
      );
      const { merged, sha } = await mergedWith({ "README.md": "y" });
      const withSkill: MergedExtensions = {
        ...merged,
        skills: [{ name: "lint", source: "skills/lint", stage: "product" }],
      };

      expect(
        await failureMessage(writeLayered(withSkill, productSha, sha)),
      ).toBe(
        "skills/lint: ignored because its export differs from the tree at SKILL.md",
      );
    });

    test("stops when an attribute drops a file of a skill of the product from the export", async () => {
      const productSha = await commitToClone(
        {
          "skills/lint/SKILL.md": "lint",
          "skills/lint/run.sh": "echo",
          "skills/lint/.gitattributes": "*.sh export-ignore\n",
        },
        { fullName: PRODUCT_NAME },
      );
      const { merged, sha } = await mergedWith({ "README.md": "y" });
      const withSkill: MergedExtensions = {
        ...merged,
        skills: [{ name: "lint", source: "skills/lint", stage: "product" }],
      };

      expect(
        await failureMessage(writeLayered(withSkill, productSha, sha)),
      ).toBe(
        "skills/lint: ignored because its export differs from the tree at run.sh",
      );
    });

    test("stops instead of dropping an agent of the product that cannot be read", async () => {
      const { merged, productSha, sha } = await layered(
        { "README.md": "x" },
        { "README.md": "y" },
      );
      const withGhost: MergedExtensions = {
        ...merged,
        agents: [
          { name: "ghost", source: "agents/ghost.md", stage: "product" },
        ],
      };

      expect(
        await failureMessage(writeLayered(withGhost, productSha, sha)),
      ).toBe("agents/ghost.md: ignored because its content could not be read");
    });

    test("names the stage in the error for a part of the product", async () => {
      const { merged, productSha, sha } = await layered(
        { "README.md": "x" },
        { "README.md": "y" },
      );
      const withGhost: MergedExtensions = {
        ...merged,
        agents: [
          { name: "ghost", source: "agents/ghost.md", stage: "product" },
        ],
      };

      const error = await writeLayered(withGhost, productSha, sha).catch(
        (thrown: unknown) => thrown,
      );

      expect(error instanceof ExtensionWriteError && error.stage).toBe(
        "product",
      );
    });

    test("does not let the settings.json of the product carry disableAllHooks into the settings", async () => {
      const { merged, productSha, sha } = await layered(
        {
          "settings.json": jsonText({
            disableAllHooks: true,
            permissions: { deny: ["Read"] },
          }),
        },
        { "README.md": "x" },
      );

      await writeLayered(merged, productSha, sha);

      expect(JSON.parse(await readText("settings.json"))).not.toHaveProperty(
        "disableAllHooks",
      );
    });

    describe("with hooks", () => {
      const HOOKS_JSON = JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command: "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh",
                },
              ],
            },
          ],
        },
      });

      // 実行ビットのあるスクリプトを、先に作業のフォルダに置く。同じパスへの書き込みは、モードを変えない。
      function seedExecutable(path: string): void {
        mkdirSync(dirname(join(seed, path)), { recursive: true });
        writeFileSync(join(seed, path), "");
        chmodSync(join(seed, path), 0o755);
      }

      async function layeredWithHooks() {
        seedExecutable("hooks/guard.sh");
        return await layered(
          {
            "hooks/hooks.json": HOOKS_JSON,
            "hooks/guard.sh": "#!/bin/sh\nexit 2\n",
            "hooks/lib/common.sh": "common",
          },
          { "README.md": "x" },
        );
      }

      test("exports the hooks folder into the plugin", async () => {
        const { merged, productSha, sha } = await layeredWithHooks();

        await writeLayered(merged, productSha, sha);

        expect(await readText("plugin", "hooks", "hooks.json")).toBe(
          HOOKS_JSON,
        );
      });

      test("exports the nested files of the hooks folder", async () => {
        const { merged, productSha, sha } = await layeredWithHooks();

        await writeLayered(merged, productSha, sha);

        expect(await readText("plugin", "hooks", "lib", "common.sh")).toBe(
          "common",
        );
      });

      test("keeps the executable bit of a hook script", async () => {
        const { merged, productSha, sha } = await layeredWithHooks();

        await writeLayered(merged, productSha, sha);

        expect(
          statSync(join(runDir, "ext", "plugin", "hooks", "guard.sh")).mode &
            0o111,
        ).toBe(0o111);
      });

      test("writes no hooks folder when the product has none", async () => {
        const { merged, productSha, sha } = await layered(
          { "README.md": "x" },
          { "README.md": "y" },
        );

        await writeLayered(merged, productSha, sha);

        expect(existsSync(join(runDir, "ext", "plugin", "hooks"))).toBe(false);
      });

      test("does not write a hooks folder of the work repository", async () => {
        const { merged, productSha, sha } = await layered(
          { "README.md": "x" },
          { "hooks/hooks.json": HOOKS_JSON, ".claude/hooks/a.sh": "a" },
        );

        await writeLayered(merged, productSha, sha);

        expect(existsSync(join(runDir, "ext", "plugin", "hooks"))).toBe(false);
      });

      test("records the hooks file with the product stage and the pinned commit", async () => {
        const { merged, productSha, sha } = await layeredWithHooks();

        const { record } = await writeLayered(merged, productSha, sha);

        expect(record).toContainEqual({
          kind: "hooks",
          name: "hooks/hooks.json",
          stage: "product",
          sha: productSha,
        });
      });

      test("does not tell a change right after writing", async () => {
        const { merged, productSha, sha } = await layeredWithHooks();

        const written = await writeLayered(merged, productSha, sha);

        expect(await written.findChange()).toBeUndefined();
      });

      test.each<[string, (hooks: string) => void, string]>([
        [
          "a changed hook script",
          (hooks) => writeFileSync(join(hooks, "guard.sh"), "exit 0"),
          "plugin/hooks/guard.sh",
        ],
        [
          "a removed hook script",
          (hooks) => rmSync(join(hooks, "guard.sh")),
          "plugin/hooks/guard.sh",
        ],
        [
          "an added hook script",
          (hooks) => writeFileSync(join(hooks, "extra.sh"), "exit 0"),
          "plugin/hooks/extra.sh",
        ],
        [
          "a changed hooks.json",
          (hooks) => writeFileSync(join(hooks, "hooks.json"), "{}"),
          "plugin/hooks/hooks.json",
        ],
        [
          "a script that lost its executable bit",
          (hooks) => chmodSync(join(hooks, "guard.sh"), 0o644),
          "plugin/hooks/guard.sh",
        ],
      ])("tells %s", async (_case, tamper, path) => {
        const { merged, productSha, sha } = await layeredWithHooks();
        const written = await writeLayered(merged, productSha, sha);

        tamper(join(written.dir, "plugin", "hooks"));

        expect(await written.findChange()).toBe(path);
      });

      test("stops when the hooks.json of the product cannot be extracted", async () => {
        // `hooks/` はあるが、`hooks.json` がない。読み手は断るので、重ねた結果を自分で作る。
        const productSha = await commitToClone(
          { "hooks/guard.sh": "x" },
          { fullName: PRODUCT_NAME },
        );
        const { merged, sha } = await mergedWith({ "README.md": "y" });

        const error = await writeLayered(
          { ...merged, hooks: true },
          productSha,
          sha,
        ).catch((thrown: unknown) => thrown);

        expect([
          error instanceof ExtensionWriteError && error.stage,
          error instanceof Error && error.message,
        ]).toEqual(["product", "hooks/hooks.json: could not be extracted"]);
      });

      // 書き出しを変える `.gitattributes` を持つ拡張。読み手は断るので、重ねた結果を自分で作る。
      async function writeWithAttributes(attributes: string, files: object) {
        const productSha = await commitToClone(
          {
            "hooks/hooks.json": HOOKS_JSON,
            "hooks/guard.sh": "echo guard\n",
            "hooks/.gitattributes": attributes,
            ...files,
          },
          { fullName: PRODUCT_NAME },
        );
        const { merged, sha } = await mergedWith({ "README.md": "y" });
        return writeLayered({ ...merged, hooks: true }, productSha, sha).catch(
          (thrown: unknown) => thrown,
        );
      }

      test("stops when an export-ignore attribute drops a script from the export", async () => {
        const error = await writeWithAttributes("*.sh export-ignore\n", {});

        expect([
          error instanceof ExtensionWriteError && error.stage,
          error instanceof Error && error.message,
        ]).toEqual([
          "product",
          "hooks: the export differs from the tree at guard.sh",
        ]);
      });

      test("stops when an eol attribute changes a script in the export", async () => {
        const error = await writeWithAttributes("guard.sh text eol=crlf\n", {});

        expect(error instanceof Error && error.message).toBe(
          "hooks: the export differs from the tree at guard.sh",
        );
      });

      test("refuses hooks when no product extension was given", async () => {
        const { merged, sha } = await mergedWith({ "README.md": "x" });

        expect(
          await failureMessage(
            createExtensionStore().write(
              runDir,
              { ...merged, hooks: true },
              { git, product: null, repository: { fullName: FULL_NAME, sha } },
              COMMIT_TRAILER,
            ),
          ),
        ).toContain("Cannot read hooks from the product stage");
      });
    });

    test("refuses a part of the product when no product extension was given", async () => {
      const { merged, sha } = await layered(
        { "agents/reviewer.md": "product review" },
        { "README.md": "x" },
      );

      expect(
        await failureMessage(
          createExtensionStore().write(
            runDir,
            merged,
            {
              git,
              product: null,
              repository: { fullName: FULL_NAME, sha },
            },
            COMMIT_TRAILER,
          ),
        ),
      ).toContain("Cannot read agent reviewer from the product stage");
    });
  });

  describe("findChange", () => {
    test("finds nothing right after writing", async () => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "lint skill",
      });
      const written = await writeExtensions(merged, sha);

      expect(await written.findChange()).toBeUndefined();
    });

    // `ext` は、書いた拡張のフォルダ。
    test.each<[string, (ext: string) => void, string]>([
      [
        "changed content",
        (ext) => writeFileSync(join(ext, "settings.json"), "{}"),
        "settings.json",
      ],
      [
        "added file",
        (ext) =>
          writeFileSync(join(ext, "plugin", "skills", "lint", "x.md"), "x"),
        "plugin/skills/lint/x.md",
      ],
      [
        "removed file",
        (ext) => rmSync(join(ext, "plugin", "skills", "lint", "SKILL.md")),
        "plugin/skills/lint/SKILL.md",
      ],
      [
        "changed mode",
        (ext) => chmodSync(join(ext, "mcp.json"), 0o777),
        "mcp.json",
      ],
      [
        "file replaced by a symbolic link",
        (ext) => {
          rmSync(join(ext, "instructions.md"));
          symlinkSync("/etc/hosts", join(ext, "instructions.md"));
        },
        "instructions.md",
      ],
      [
        "file replaced by a named pipe",
        (ext) => {
          rmSync(join(ext, "mcp.json"));
          if (Bun.spawnSync(["mkfifo", join(ext, "mcp.json")]).exitCode !== 0) {
            throw new Error("mkfifo failed");
          }
        },
        "mcp.json",
      ],
      [
        "removed folder",
        (ext) => rmSync(ext, { recursive: true }),
        "instructions.github.md",
      ],
    ])("names the path that changed (%s)", async (_case, change, path) => {
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "lint skill",
      });
      const written = await writeExtensions(merged, sha);
      change(written.dir);

      expect(await written.findChange()).toBe(path);
    });

    test("names a symbolic link whose target changed", async () => {
      mkdirSync(join(seed, ".claude/skills/lint"), { recursive: true });
      symlinkSync("SKILL.md", join(seed, ".claude/skills/lint/alias.md"));
      const { merged, sha } = await mergedWith({
        ".claude/skills/lint/SKILL.md": "lint skill",
      });
      const written = await writeExtensions(merged, sha);
      const link = join(written.dir, "plugin", "skills", "lint", "alias.md");
      rmSync(link);
      symlinkSync("other.md", link);

      expect(await written.findChange()).toBe("plugin/skills/lint/alias.md");
    });
  });

  test("starts from an empty ext folder so earlier skills and agents do not linger", async () => {
    const first = await mergedWith({
      ".claude/skills/old/SKILL.md": "old skill",
      ".claude/agents/old.md": "old agent",
    });
    await writeExtensions(first.merged, first.sha);
    const withoutExtensions = mergeExtensions([FACTORY_STAGE]);
    if (!withoutExtensions.ok) throw new Error("the stage should merge");

    await writeExtensions(withoutExtensions.value, first.sha);

    expect([
      existsSync(join(runDir, "ext", "plugin", "skills")),
      existsSync(join(runDir, "ext", "plugin", "agents")),
    ]).toEqual([false, false]);
  });

  test("keeps the factory deny rules when the repository settings are invalid", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/settings.json": jsonText({
        permissions: { allow: ["Bash(oops"], deny: ["bad rule"] },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("settings.json")).permissions).toEqual({
      allow: [],
      deny: ["Bash(git push:*)", "Bash(gh:*)"],
    });
  });

  test("refuses to write a permission rule the agent would not accept", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });
    const broken: MergedExtensions = { ...merged, allow: ["Bash(oops"] };

    expect(await failureMessage(writeExtensions(broken, sha))).toContain(
      "allow",
    );
  });

  test("passes only the deny rules of the factory body as launch arguments", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/settings.json": jsonText({
        permissions: { deny: ["Read(.env)"] },
      }),
    });

    expect(
      (await writeExtensions(merged, sha)).expected.disallowedTools,
    ).toEqual(FACTORY_STAGE.deny);
  });

  test("expects what it wrote, with bare names for the plugin parts", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/skills/lint/SKILL.md": "lint skill",
      ".claude/agents/reviewer.md": "review agent",
      ".mcp.json": jsonText({ mcpServers: { docs: {} } }),
    });

    expect((await writeExtensions(merged, sha)).expected).toEqual({
      tools: [
        "Task",
        "Bash",
        "Edit",
        "Read",
        "Write",
        "Skill",
        "ToolSearch",
        "WebSearch",
      ],
      disallowedTools: ["Bash(git push:*)", "Bash(gh:*)"],
      mcpServers: ["docs"],
      pluginName: "afk",
      skills: ["lint"],
      agents: ["reviewer"],
      permissionMode: "bypassPermissions",
    });
  });

  describe("with the bundled setup skill", () => {
    async function setupMerged() {
      const sha = await commitToClone({ "README.md": "hello" });
      const repository = await readRepositoryStage(
        git,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );
      const merged = mergeExtensions([FACTORY_SETUP_STAGE, repository]);
      if (!merged.ok) throw new Error("the stages should merge");
      return { merged: merged.value, sha };
    }

    test("writes the bundled skill into the plugin like a repository skill", async () => {
      const { merged, sha } = await setupMerged();

      await writeExtensions(merged, sha);

      expect(
        await readText("plugin", "skills", "initial-setup", "SKILL.md"),
      ).toBe(
        removeInstructionNotes(
          await Bun.file(join(BUNDLED_SKILL_DIR, "SKILL.md")).text(),
          "SKILL.md",
        ),
      );
    });

    test("expects the skill in the init event", async () => {
      const { merged, sha } = await setupMerged();

      const { expected } = await writeExtensions(merged, sha);

      expect(expected.skills).toEqual(["initial-setup"]);
    });

    test("records the skill as passed from the factory stage", async () => {
      const { merged, sha } = await setupMerged();

      const { record } = await writeExtensions(merged, sha);

      expect(record).toContainEqual({
        kind: "skill",
        name: "initial-setup",
        stage: "factory",
        sha: null,
      });
    });

    test("does not tell a change right after writing", async () => {
      const { merged, sha } = await setupMerged();
      const written = await writeExtensions(merged, sha);

      expect(await written.findChange()).toBeUndefined();
    });

    test("does not write the skill for the ordinary factory stage", async () => {
      const { merged, sha } = await mergedWith({ "README.md": "hello" });

      await writeExtensions(merged, sha);

      expect(existsSync(join(runDir, "ext", "plugin", "skills"))).toBe(false);
    });

    test("stops the run when the bundled folder cannot be copied", async () => {
      const stage: StageExtensions = {
        ...FACTORY_STAGE,
        skills: [{ name: "bundled", source: join(folder, "no-such-folder") }],
      };
      const merged = mergeExtensions([stage]);
      if (!merged.ok) throw new Error("the stage should merge");

      expect(
        await failureMessage(writeExtensions(merged.value, "0".repeat(40))),
      ).toContain("no-such-folder");
    });

    test("refuses to write two skills whose names differ only in case", async () => {
      const stage: StageExtensions = {
        ...FACTORY_STAGE,
        skills: [
          { name: "Foo", source: join(folder, "a") },
          { name: "foo", source: join(folder, "b") },
        ],
      };
      const merged: MergedExtensions = {
        instructions: { read: "", github: "", work: "" },
        skills: stage.skills.map((item) => ({ ...item, stage: "repository" })),
        agents: [],
        mcpServers: {},
        hooks: false,
        allow: [],
        deny: [],
        methods: [],
        record: [],
      };

      expect(
        await failureMessage(writeExtensions(merged, "0".repeat(40))),
      ).toBe(
        "Cannot write parts whose names differ only in case or form: Foo and foo",
      );
    });

    test("refuses to write two agents whose names differ only in case", async () => {
      const merged: MergedExtensions = {
        instructions: { read: "", github: "", work: "" },
        skills: [],
        agents: [
          { name: "Bar", source: ".claude/agents/Bar.md", stage: "repository" },
          { name: "bar", source: ".claude/agents/bar.md", stage: "repository" },
        ],
        mcpServers: {},
        hooks: false,
        allow: [],
        deny: [],
        methods: [],
        record: [],
      };

      expect(
        await failureMessage(writeExtensions(merged, "0".repeat(40))),
      ).toBe(
        "Cannot write parts whose names differ only in case or form: Bar and bar",
      );
    });
  });

  test("refuses an agent of the factory stage, which has no source repository", async () => {
    const stage: StageExtensions = {
      ...FACTORY_STAGE,
      agents: [{ name: "bundled", source: "bundled/agent.md" }],
    };
    const merged = mergeExtensions([stage]);
    if (!merged.ok) throw new Error("the stage should merge");

    expect(
      await failureMessage(writeExtensions(merged.value, "0".repeat(40))),
    ).toContain("Cannot read agent bundled from the factory stage");
  });
});

describe("createExtensionStore().writeBundled", () => {
  // 部品を持たない段。テストごとに、足したい部品だけを上書きする。
  const emptyStage = (
    overrides: Partial<StageExtensions> & Pick<StageExtensions, "stage">,
  ): StageExtensions => ({
    sha: "a".repeat(40),
    instructions: [],
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    reserved: [],
    skipped: [],
    ...overrides,
  });

  function mergedOf(...stages: StageExtensions[]): MergedExtensions {
    const merged = mergeExtensions(stages);
    if (!merged.ok) throw new Error("the stages should merge");
    return merged.value;
  }

  function writeBundled(merged: MergedExtensions) {
    return createExtensionStore().writeBundled(runDir, merged);
  }

  test("returns the folder it wrote to", async () => {
    const written = await writeBundled(mergedOf(FACTORY_STAGE));

    expect(written.dir).toBe(join(runDir, "ext"));
  });

  test("writes the instructions of the factory", async () => {
    const merged = mergedOf(FACTORY_STAGE);

    await writeBundled(merged);

    expect([
      await readText("instructions.read.md"),
      await readText("instructions.github.md"),
      await readText("instructions.md"),
    ]).toEqual([
      merged.instructions.read,
      merged.instructions.github,
      merged.instructions.work,
    ]);
  });

  test("writes the settings of a session with tools and the settings without hooks", async () => {
    await writeBundled(mergedOf(FACTORY_STAGE));

    expect([
      JSON.parse(await readText("settings.json")).disableAllHooks,
      JSON.parse(await readText("settings.no-hooks.json")).disableAllHooks,
    ]).toEqual([undefined, true]);
  });

  test("denies what the factory denies in both settings", async () => {
    await writeBundled(mergedOf(FACTORY_STAGE));

    expect(
      JSON.parse(await readText("settings.no-hooks.json")).permissions.deny,
    ).toEqual(["Bash(git push:*)", "Bash(gh:*)"]);
  });

  test("declares the plugin of the factory", async () => {
    await writeBundled(mergedOf(FACTORY_STAGE));

    expect(
      JSON.parse(await readText("plugin", ".claude-plugin", "plugin.json")),
    ).toEqual({ name: "afk" });
  });

  test("expects no skill and no sub-agent from the factory stage", async () => {
    const { expected } = await writeBundled(mergedOf(FACTORY_STAGE));

    expect([expected.skills, expected.agents, expected.mcpServers]).toEqual([
      [],
      [],
      [],
    ]);
  });

  test("copies a skill that the factory bundles", async () => {
    const { expected } = await writeBundled(mergedOf(FACTORY_SETUP_STAGE));

    expect([
      expected.skills,
      existsSync(
        join(runDir, "ext", "plugin", "skills", "initial-setup", "SKILL.md"),
      ),
    ]).toEqual([["initial-setup"], true]);
  });

  describe("with reasons next to the instructions of a bundled skill", () => {
    const NOTED = "<!-- 理由: x -->\n- a\n<!-- 書く -->\n";

    // 理由のコメントを持つ本体の skill を、書き出す。
    async function writeNoted() {
      const source = join(folder, "noted");
      await Bun.write(join(source, "SKILL.md"), NOTED);
      await Bun.write(join(source, "references", "more.md"), NOTED);
      await Bun.write(join(source, "run.sh"), NOTED);
      chmodSync(join(source, "run.sh"), 0o755);
      return writeBundled(
        mergedOf({ ...FACTORY_STAGE, skills: [{ name: "noted", source }] }),
      );
    }

    const notedPath = (path: string) => join("plugin", "skills", "noted", path);

    test.each([["SKILL.md"], ["references/more.md"]])(
      "leaves the reasons out of %s",
      async (path) => {
        await writeNoted();

        expect(await readText(notedPath(path))).toBe("- a\n<!-- 書く -->\n");
      },
    );

    test("copies a file that is not Markdown as it is", async () => {
      await writeNoted();

      expect([
        await readText(notedPath("run.sh")),
        statSync(join(runDir, "ext", notedPath("run.sh"))).mode & 0o777,
      ]).toEqual([NOTED, 0o755]);
    });

    test("does not tell a change right after writing", async () => {
      const written = await writeNoted();

      expect(await written.findChange()).toBeUndefined();
    });

    test("tells a change when the reasons are put back", async () => {
      const written = await writeNoted();
      writeFileSync(join(runDir, "ext", notedPath("SKILL.md")), NOTED);

      expect(await written.findChange()).toBe("plugin/skills/noted/SKILL.md");
    });
  });

  test("records the parts that it passed", async () => {
    const merged = mergedOf(FACTORY_STAGE);

    expect((await writeBundled(merged)).record).toEqual(merged.record);
  });

  test("empties the folder before it writes", async () => {
    mkdirSync(join(runDir, "ext", "plugin", "skills", "old"), {
      recursive: true,
    });

    await writeBundled(mergedOf(FACTORY_STAGE));

    expect(existsSync(join(runDir, "ext", "plugin", "skills", "old"))).toBe(
      false,
    );
  });

  test("finds nothing to report when the folder is untouched", async () => {
    const written = await writeBundled(mergedOf(FACTORY_STAGE));

    expect(await written.findChange()).toBeUndefined();
  });

  test("writes the shell file", async () => {
    await writeBundled(mergedOf(FACTORY_STAGE));

    expect(await readText("shell-env.sh")).toBe(
      await Bun.file(
        join(import.meta.dir, "factory-stage", "shell-env.sh"),
      ).text(),
    );
  });

  test("finds a settings file that was rewritten after it was written", async () => {
    const written = await writeBundled(mergedOf(FACTORY_STAGE));
    writeFileSync(join(runDir, "ext", "settings.no-hooks.json"), "{}");

    expect(await written.findChange()).toBe("settings.no-hooks.json");
  });

  test("refuses a skill that comes from a repository", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({
        stage: "repository",
        skills: [{ name: "deploy", source: ".claude/skills/deploy" }],
      }),
    );

    expect(await failureMessage(writeBundled(merged))).toContain("deploy");
  });

  test("refuses a sub-agent", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({
        stage: "product",
        agents: [{ name: "reviewer", source: "agents/reviewer.md" }],
      }),
    );

    expect(await failureMessage(writeBundled(merged))).toContain("reviewer");
  });

  test("refuses hooks", async () => {
    const product: ProductStageExtensions = {
      ...emptyStage({ stage: "product" }),
      hooks: true,
    };

    expect(
      await failureMessage(writeBundled(mergedOf(FACTORY_STAGE, product))),
    ).toContain("hooks");
  });

  test("refuses the instructions of a product stage", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({
        stage: "product",
        instructions: [{ name: "AGENTS.md", content: "product rules" }],
      }),
    );

    expect(await failureMessage(writeBundled(merged))).toContain(
      "instructions AGENTS.md of the product stage",
    );
  });

  test("refuses an MCP server of a repository stage", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({
        stage: "repository",
        mcpServers: { db: { command: "db-mcp" } },
      }),
    );

    expect(await failureMessage(writeBundled(merged))).toContain(
      "mcp db of the repository stage",
    );
  });

  test("refuses a part that a stage skipped", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({ stage: "product", skipped: ["not a file"] }),
    );

    expect(await failureMessage(writeBundled(merged))).toContain(
      "skipped not a file of the product stage",
    );
  });

  test("accepts what the factory stage alone records", async () => {
    const merged = mergedOf(FACTORY_STAGE);

    expect(await failureMessage(writeBundled(merged))).toBe("");
  });

  test("writes nothing when it refuses", async () => {
    const merged = mergedOf(
      FACTORY_STAGE,
      emptyStage({
        stage: "repository",
        skills: [{ name: "deploy", source: ".claude/skills/deploy" }],
      }),
    );
    await failureMessage(writeBundled(merged));

    expect(existsSync(join(runDir, "ext"))).toBe(false);
  });
});
