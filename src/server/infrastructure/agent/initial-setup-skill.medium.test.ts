import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { setupPrTextPrompt } from "@/server/application/run-work-item-setup-prompts";
import {
  CLAUDE_MD_LIMITS,
  CLAUDE_MD_PATH,
  claudeMdFileViolations,
} from "@/server/domain/claude-md";
import { hasShellSymbols } from "@/server/domain/command-rules";
import {
  COMPOSE_PATH,
  CONFIG_LIMITS,
  CONFIG_PATH,
  configViolations,
  isNoOpCheck,
  requiresExactly,
  setupRequirements,
} from "@/server/domain/config-rules";
import { foldName, SETUP_SKILL_NAME } from "@/server/domain/extension";
import { PR_NOTE_GUIDANCE } from "@/server/domain/setup-pr";
import { removeInstructionNotes } from "@/server/infrastructure/agent/instruction-notes";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";

// 本体の初期設定の skill は、エージェントが読む手順の SSOT である。
// 手順の中の例と数と一覧は、コードが持つ値でもある。ここで突き合わせて、食い違いを防ぐ。
const SKILL_DIR = join(
  import.meta.dir,
  "factory-stage",
  "skills",
  SETUP_SKILL_NAME,
);

// 理由のコメントを除いた、エージェントに渡る文を読む。
const readSkillFile = async (name: string) =>
  removeInstructionNotes(await Bun.file(join(SKILL_DIR, name)).text(), name);
const skill = await readSkillFile("SKILL.md");
const dockerRules = await readSkillFile("docker.md");

// 文の中の、```json の囲みの中身。
function jsonBlocksOf(text: string): readonly string[] {
  return Array.from(
    text.matchAll(/```json\n([\s\S]*?)\n```/g),
    (match) => match[1] ?? "",
  );
}
const plainExamples = jsonBlocksOf(skill);
const dockerExamples = jsonBlocksOf(dockerRules);
const jsonExamples = [...plainExamples, ...dockerExamples];

// skill の、`marker` を含む行の、バッククォートで包んだ語。
function listedIn(marker: string): ReadonlySet<string> {
  const line = skill.split("\n").find((text) => text.includes(marker)) ?? "";
  return new Set(
    Array.from(line.matchAll(/`([^`]+)`/g), (match) => match[1] ?? ""),
  );
}

describe("the frontmatter of the setup skill", () => {
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? "";
  const fields = Bun.YAML.parse(frontmatter);

  test("names the skill after its folder", () => {
    expect(fields).toMatchObject({ name: SETUP_SKILL_NAME });
  });

  test("has no hooks, which would run commands outside the agent's tool calls", () => {
    expect(Object.keys(Object(fields)).map(foldName)).not.toContain("hooks");
  });

  test("describes when to use the skill", () => {
    expect(fields).toMatchObject({
      description: expect.stringContaining("初期設定のタスクを頼まれたら"),
    });
  });
});

describe("the rules for a setup that uses Docker", () => {
  test("shows a config", () => {
    expect(dockerExamples).not.toEqual([]);
  });

  test("names the file that the item may add", () => {
    expect(dockerRules).toContain(`\`${COMPOSE_PATH}\``);
  });
});

describe("the config examples of the setup skill", () => {
  test.each([
    ...plainExamples.map((example) => [false, example] as const),
    ...dockerExamples.map((example) => [true, example] as const),
  ])(
    "asks for what the factory demands when Docker is %p: %s",
    (docker, example) => {
      const read = parseRepoConfig(example);

      expect(
        read.kind === "present" &&
          requiresExactly(read.config, setupRequirements(docker)),
      ).toBe(true);
    },
  );

  test("has an example that shows the shape", () => {
    expect(jsonExamples.length).toBeGreaterThanOrEqual(1);
  });

  test.each(jsonExamples.map((example) => [example]))(
    "reads as a config with the real schema: %s",
    (example) => {
      expect(parseRepoConfig(example).kind).toBe("present");
    },
  );

  test("marks the format check of an example with its kind", () => {
    const kinds = jsonExamples.flatMap((example) => {
      const read = parseRepoConfig(example);
      return read.kind === "present"
        ? read.config.checks.flatMap((check) => check.kind ?? [])
        : [];
    });

    expect(kinds).toContain("format");
  });

  test.each(jsonExamples.map((example) => [example]))(
    "breaks no rule of the config: %s",
    (example) => {
      const read = parseRepoConfig(example);

      expect(
        read.kind === "present" ? configViolations(read.config) : "unreadable",
      ).toEqual([]);
    },
  );

  test.each(jsonExamples.map((example) => [example]))(
    "has no check that verifies nothing: %s",
    (example) => {
      const read = parseRepoConfig(example);

      expect(
        read.kind === "present"
          ? read.config.checks.filter((check) => isNoOpCheck(check.run))
          : "unreadable",
      ).toEqual([]);
    },
  );

  // 既定の値は、手で写さず、最小の設定をスキーマで読んだ結果から取る。
  const minimal = parseRepoConfig(
    JSON.stringify({ checks: [{ name: "t", run: "x" }] }),
  );
  const defaults: Readonly<Record<string, unknown>> =
    minimal.kind === "present"
      ? {
          setup: minimal.config.setup,
          prTemplate: minimal.config.prTemplate,
          protectedPaths: minimal.config.protectedPaths,
          workflowChanges: minimal.config.workflowChanges,
        }
      : {};

  test("reads the defaults from the schema", () => {
    expect(Object.keys(defaults).toSorted()).toEqual([
      "prTemplate",
      "protectedPaths",
      "setup",
      "workflowChanges",
    ]);
  });

  test.each(jsonExamples.map((example) => [example]))(
    "writes no key whose value is the default: %s",
    (example) => {
      const written: unknown = JSON.parse(example);

      expect(
        Object.entries(defaults).filter(
          ([key, value]) =>
            typeof written === "object" &&
            written !== null &&
            Object.hasOwn(written, key) &&
            JSON.stringify(Reflect.get(written, key)) === JSON.stringify(value),
        ),
      ).toEqual([]);
    },
  );
});

describe("the numbers of the setup skill", () => {
  test.each([
    [
      `コマンドは、印字できる ASCII の1行で、${CONFIG_LIMITS.commandLength}字までです。`,
    ],
    [
      `\`setup\` は${CONFIG_LIMITS.setupCommands}件まで、\`checks\` は${CONFIG_LIMITS.checks}件まで、\`protectedPaths\` は${CONFIG_LIMITS.protectedPaths}件までです。`,
    ],
    [`重ならず、${CONFIG_LIMITS.checkNameLength}字までです。`],
    [`制御文字を含まない${CONFIG_LIMITS.pathLength}字までです。`],
    [
      `ファイルは${CLAUDE_MD_LIMITS.lines}行までで、1行は${CLAUDE_MD_LIMITS.lineLength}字までです。`,
    ],
  ])("states %s", (sentence) => {
    expect(skill).toContain(sentence);
  });

  test("states how many services a config may have", () => {
    expect(dockerRules).toContain(
      `${CONFIG_LIMITS.serviceCommands}件までです。`,
    );
  });
});

describe("the lists of the setup skill", () => {
  test("names the two files that the setup item may change", () => {
    expect([
      skill.includes(CONFIG_PATH),
      skill.includes(CLAUDE_MD_PATH),
    ]).toEqual([true, true]);
  });

  test("lists exactly the shell symbols that the factory refuses", () => {
    const listed = /シェルの記号: (.*)$/m.exec(skill)?.[1]?.split(" ") ?? [];
    const refused = Array.from({ length: 0x7e - 0x21 + 1 }, (_, index) =>
      String.fromCodePoint(0x21 + index),
    ).filter(hasShellSymbols);

    expect(new Set(listed)).toEqual(new Set(refused));
  });

  // 左右どちらにも漏れがないように、確かめる語の全体を決め、skill が挙げるかと、ファクトリーが断るかが、語ごとに一致することを見る。
  test.each([
    ["true"],
    [":"],
    ["echo"],
    ["printf"],
    ["exit"],
    ["false"],
    ["sleep"],
    ["cd"],
    ["pwd"],
    ["ls"],
    ["bun"],
    ["test"],
    ["git"],
  ])(
    "names %s as a check that verifies nothing exactly when the factory refuses it",
    (word) => {
      expect(listedIn("で始まるコマンドも、何も確かめません").has(word)).toBe(
        isNoOpCheck(word),
      );
    },
  );

  test.each([["git status"], ["git diff"], ["git diff --check HEAD"]])(
    "names %s as a check that verifies nothing, and the factory agrees",
    (command) => {
      expect([
        listedIn("HEAD との差分").has(command),
        isNoOpCheck(command),
      ]).toEqual([true, true]);
    },
  );

  test.each([
    ["\\"],
    ["//"],
    ["www."],
    ["]("],
    [":"],
    ["."],
    ["/"],
    ["["],
    [")"],
    ["http"],
  ])(
    "lists %s as a fragment that CLAUDE.md may not have exactly when the factory refuses it",
    (fragment) => {
      expect(listedIn("を含む行は使えません").has(fragment)).toBe(
        claudeMdFileViolations(`a ${fragment} b`).length > 0,
      );
    },
  );
});

describe("the CLAUDE.md sentences of the setup skill", () => {
  test("says that emoji cannot be used, and the factory refuses them", () => {
    expect([
      skill.includes("絵文字は使えません"),
      claudeMdFileViolations("a \u{1F604} b").length > 0,
    ]).toEqual([true, true]);
  });

  test.each([["@"], ["<"]])(
    "says that %s cannot be written outside a code span, and the factory refuses it",
    (mark) => {
      expect([
        skill.includes(`コードの範囲の外に、\`@\` と \`<\` を書けません`),
        claudeMdFileViolations(`a ${mark} b`).length > 0,
        claudeMdFileViolations(`a \`${mark}\` b`).length === 0,
      ]).toEqual([true, true, true]);
    },
  );
});

describe("the notes for the pull request", () => {
  test.each(PR_NOTE_GUIDANCE.map((line) => [line]))(
    "has the line that the prompt copies: %s",
    (line) => {
      expect(skill).toContain(line);
    },
  );

  test.each(PR_NOTE_GUIDANCE.map((line) => [line]))(
    "is copied into the prompt that asks for the notes: %s",
    (line) => {
      expect(
        setupPrTextPrompt({ base: "template", additions: [] }, () => "nonce"),
      ).toContain(line);
    },
  );
});
