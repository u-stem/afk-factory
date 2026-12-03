import { join, posix } from "node:path";

import { z } from "zod";

import type {
  ExtensionStore,
  WrittenExtensions,
} from "@/server/application/ports/extension-store";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  ExpectedInit,
  MergedExtensions,
  NamedItem,
  StageExtensions,
} from "@/server/domain/extension";

// 段1の同梱ファイルは、サーバーのソースと一緒に置き、実行時にこのファイルからの相対で読む。
const FACTORY_STAGE_DIR = join(import.meta.dir, "factory-stage");

// ファクトリーの plugin の名前。skill とサブエージェントは `afk:<name>` で現れる。
const PLUGIN_NAME = "afk";

// `--tools` で許す組み込みの道具。`system/init` の `tools` と突き合わせる。
const ALLOWED_TOOLS = [
  "Task",
  "Bash",
  "Edit",
  "Read",
  "Write",
  "Skill",
  "ToolSearch",
  "WebSearch",
] as const;

const PERMISSION_MODE = "bypassPermissions";

// コミットの末尾に付ける行。エージェントの指示（`factory-stage/instructions.md`）にも同じ行がある。
const COMMIT_ATTRIBUTION = "Co-Authored-By: Claude <noreply@anthropic.com>";

const SKILLS_DIR = ".claude/skills";
const AGENTS_DIR = ".claude/agents";

// `.claude/settings.json` のうち、読むのは permissions の allow と deny だけ。
// hooks は段2に置く。env と model は、接続先や認証を書き換えられるので読まない。
// zod は知らないキーを捨てるので、ほかのキーは読んだ結果に残らない。
const permissionsSettingsSchema = z.object({
  permissions: z
    .object({
      allow: z.array(z.string()).default([]),
      deny: z.array(z.string()).default([]),
    })
    .default({ allow: [], deny: [] }),
});

const mcpConfigSchema = z.object({
  mcpServers: z.record(z.string(), z.unknown()).default({}),
});

// 書いた `settings.json` の読み戻しの形。`claude -p` は、検証を通らない設定を黙って無視する。
const writtenSettingsSchema = z.object({
  permissions: z.object({
    allow: z.array(z.string()),
    deny: z.array(z.string()),
  }),
  attribution: z.object({ commit: z.string(), pr: z.string() }),
});

async function loadFactoryStage(): Promise<StageExtensions> {
  const [instructions, settingsText] = await Promise.all([
    Bun.file(join(FACTORY_STAGE_DIR, "instructions.md")).text(),
    Bun.file(join(FACTORY_STAGE_DIR, "settings.json")).text(),
  ]);
  // 同梱のファイルなので、読めなければ例外にして、起動のときに気づく。
  const settings = permissionsSettingsSchema.parse(JSON.parse(settingsText));
  return {
    stage: "factory",
    sha: null,
    instructions,
    skills: [],
    agents: [],
    mcpServers: {},
    allow: settings.permissions.allow,
    deny: settings.permissions.deny,
    reserved: [],
  };
}

/**
 * 段1(ファクトリーの既定)。afk-factory に同梱したファイルから作る。
 */
export const FACTORY_STAGE: StageExtensions = await loadFactoryStage();

// JSON のファイルを読んで検証する。ないときは黙って、読めないときは記録を残して、undefined を返す。
async function readJsonFile<T>(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  path: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const text = await git.readFile(fullName, sha, path);
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    warnUnreadable(fullName, sha, path);
    return undefined;
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    warnUnreadable(fullName, sha, path);
    return undefined;
  }
  return parsed.data;
}

// 読めなかった部品は、ないものとして扱って先へ進む。ここで残す記録が、あとで原因をたどる手がかりになる。
function warnUnreadable(fullName: string, sha: string, path: string): void {
  console.warn(
    `Ignoring unreadable ${path} in ${fullName} at ${sha}: it is not valid JSON of the expected shape`,
  );
}

// 先頭の `<dir>/` を除いた残りを、`pattern` の最初の括弧で取り出す。合わないパスは捨てる。
function namesMatching(
  paths: readonly string[],
  pattern: RegExp,
): readonly string[] {
  return paths.flatMap((path) => {
    const name = pattern.exec(path)?.[1];
    return name === undefined ? [] : [name];
  });
}

/**
 * 段3(リポジトリの拡張)を、着手のコミットの時点から読む。
 *
 * 読むのは、ルートの `CLAUDE.md`、`.claude/skills/<name>/`、`.claude/agents/<name>.md`、`.mcp.json` の `mcpServers`、`.claude/settings.json` の `permissions.allow` と `permissions.deny` だけ。
 * 入れ子の `CLAUDE.md` と、`settings.json` のほかのキーは読まない。
 * 読めない JSON は、その部品がないものとして扱い、警告を残す。
 * skill は `SKILL.md` があるフォルダだけを数える。ないものを数えると、`system/init` に現れず食い違いになるため。
 *
 * @param git 複製を読む `GitWorkspace`。先に `sync` してあること。
 * @param fullName GitHub の `owner/name`。
 * @param sha 読む時点のコミット。
 * @returns 段3の拡張。
 */
export async function readRepositoryStage(
  git: GitWorkspace,
  fullName: string,
  sha: string,
): Promise<StageExtensions> {
  const [instructions, skillFiles, agentFiles, mcp, settings] =
    await Promise.all([
      git.readFile(fullName, sha, "CLAUDE.md"),
      git.listFiles(fullName, sha, SKILLS_DIR),
      git.listFiles(fullName, sha, AGENTS_DIR),
      readJsonFile(git, fullName, sha, ".mcp.json", mcpConfigSchema),
      readJsonFile(
        git,
        fullName,
        sha,
        ".claude/settings.json",
        permissionsSettingsSchema,
      ),
    ]);
  const skills: NamedItem[] = namesMatching(
    skillFiles,
    /^\.claude\/skills\/([^/]+)\/SKILL\.md$/,
  ).map((name) => ({ name, source: `${SKILLS_DIR}/${name}` }));
  const agents: NamedItem[] = namesMatching(
    agentFiles,
    /^\.claude\/agents\/([^/]+)\.md$/,
  ).map((name) => ({ name, source: `${AGENTS_DIR}/${name}.md` }));
  return {
    stage: "repository",
    sha,
    instructions: instructions ?? null,
    skills,
    agents,
    mcpServers: mcp?.mcpServers ?? {},
    allow: settings?.permissions.allow ?? [],
    deny: settings?.permissions.deny ?? [],
    reserved: [],
  };
}

type Sources = Parameters<ExtensionStore["write"]>[2];

// 段3の部品だけを、リポジトリから取り出せる。段1に skill とサブエージェントを同梱するときに、ここを広げる。
function assertFromRepository(
  kind: "skill" | "agent",
  item: { readonly name: string; readonly stage: string },
): void {
  if (item.stage !== "repository") {
    throw new Error(
      `Cannot read ${kind} ${item.name} from the ${item.stage} stage: only repository extensions can be copied`,
    );
  }
}

// リポジトリのファイルを書き写す。中身を読めないもの(サブモジュールやシンボリックリンク)は写さない。
async function copyFromGit(
  sources: Sources,
  from: string,
  to: string,
): Promise<void> {
  const text = await sources.git.readFile(sources.fullName, sources.sha, from);
  if (text === undefined) return;
  await Bun.write(to, text);
}

async function writeSkill(
  sources: Sources,
  pluginDir: string,
  item: MergedExtensions["skills"][number],
): Promise<void> {
  assertFromRepository("skill", item);
  const files = await sources.git.listFiles(
    sources.fullName,
    sources.sha,
    item.source,
  );
  for (const file of files) {
    await copyFromGit(
      sources,
      file,
      join(pluginDir, "skills", item.name, posix.relative(item.source, file)),
    );
  }
}

async function writeAgent(
  sources: Sources,
  pluginDir: string,
  item: MergedExtensions["agents"][number],
): Promise<void> {
  assertFromRepository("agent", item);
  await copyFromGit(
    sources,
    item.source,
    join(pluginDir, "agents", `${item.name}.md`),
  );
}

function expectedInit(merged: MergedExtensions): ExpectedInit {
  return {
    tools: ALLOWED_TOOLS,
    mcpServers: Object.keys(merged.mcpServers),
    pluginName: PLUGIN_NAME,
    skills: merged.skills.map((item) => item.name),
    agents: merged.agents.map((item) => item.name),
    permissionMode: PERMISSION_MODE,
  };
}

/**
 * 拡張のファイルを書く `ExtensionStore` を作る。
 */
export function createExtensionStore(): ExtensionStore {
  return {
    async write(runDir, merged, sources): Promise<WrittenExtensions> {
      const dir = join(runDir, "ext");
      const pluginDir = join(dir, "plugin");
      await Bun.write(join(dir, "instructions.md"), merged.instructions);
      await writeSettings(dir, merged);
      await Bun.write(
        join(dir, "mcp.json"),
        JSON.stringify({ mcpServers: merged.mcpServers }, null, 2),
      );
      await Bun.write(
        join(pluginDir, ".claude-plugin", "plugin.json"),
        JSON.stringify({ name: PLUGIN_NAME }),
      );
      for (const item of merged.skills) {
        await writeSkill(sources, pluginDir, item);
      }
      for (const item of merged.agents) {
        await writeAgent(sources, pluginDir, item);
      }
      return { dir, expected: expectedInit(merged) };
    },
  };
}

// 設定を書き、読み戻して検証する。形が違えば例外になる。
async function writeSettings(
  dir: string,
  merged: MergedExtensions,
): Promise<void> {
  const path = join(dir, "settings.json");
  await Bun.write(
    path,
    JSON.stringify(
      {
        permissions: { allow: merged.allow, deny: merged.deny },
        attribution: { commit: COMMIT_ATTRIBUTION, pr: "" },
      },
      null,
      2,
    ),
  );
  writtenSettingsSchema.parse(JSON.parse(await Bun.file(path).text()));
}
