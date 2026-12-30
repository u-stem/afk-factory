import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, posix } from "node:path";

import { z } from "zod";

import {
  type ExtensionSource,
  type ExtensionSources,
  type ExtensionStore,
  ExtensionWriteError,
  type WrittenExtensions,
} from "@/server/application/ports/extension-store";
import type {
  GitWorkspace,
  TreeEntry,
} from "@/server/application/ports/git-workspace";
import { AGENT_GITHUB_SERVER_NAME } from "@/server/domain/agent-github";
import { TOOL_SEARCH_TOOL } from "@/server/domain/agent-tools";
import {
  AGENTS_MD_PATH,
  CLAUDE_MD_PATH,
  DOT_CLAUDE_MD_PATH,
} from "@/server/domain/claude-md";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import {
  AGENT_PLUGIN_NAME,
  collidingNames,
  type ExpectedInit,
  type ExtensionStage,
  foldName,
  HOOKS_DIR,
  HOOKS_FILE,
  INSTRUCTION_AUDIENCES,
  INSTRUCTION_FILES,
  type InstructionFile,
  isValidPermissionRule,
  MCP_READ_ONLY_FILE,
  type MergedExtensions,
  type NamedItem,
  SETTINGS_DENY_TOOLS_FILE,
  SETTINGS_FILE,
  SETTINGS_NO_HOOKS_FILE,
  SETUP_SKILL_NAME,
  SHELL_ENV_FILE,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  GUARDED_READ_TOOLS,
  READ_GUARD_SCRIPT_FILE,
  SETTINGS_READ_GUARD_FILE,
} from "@/server/domain/read-guard";
import {
  FORMER_REPOSITORY_METHODS_DIR,
  isBlankMethod,
  type MethodFile,
  type MethodProblem,
  methodProblem,
  METHODS_DIR,
  REPOSITORY_METHODS_DIR,
} from "@/server/domain/stage-methods";
import {
  describeDroppedKeys,
  normaliseFrontmatter,
  type PartKind,
} from "@/server/infrastructure/agent/frontmatter-normalise";
import { countInstructionImports } from "@/server/infrastructure/agent/instruction-imports";
import {
  dropInstructionNotes,
  removeInstructionNotes,
} from "@/server/infrastructure/agent/instruction-notes";
import { gitBlobId } from "@/server/infrastructure/git/blob-id";
import { shellWord } from "@/server/infrastructure/process/shell-word";

// 本体のファイルは、サーバーのソースと一緒に置き、実行時にこのファイルからの相対で読む。
const FACTORY_STAGE_DIR = join(import.meta.dir, "factory-stage");

// `--tools` で許す組み込みの道具。`system/init` の `tools` と突き合わせる。
const ALLOWED_TOOLS = [
  "Task",
  "Bash",
  "Edit",
  "Read",
  "Write",
  "Skill",
  TOOL_SEARCH_TOOL,
  "WebSearch",
] as const;

const PERMISSION_MODE = "bypassPermissions";

// 記録に残す、捨てた値の長さの上限。
const MAX_NOTE_VALUE = 80;

// skill の本体のファイルの名前を、`foldName` にかけた形。
const SKILL_FILE_FOLDED = "skill.md";

const SKILLS_DIR = ".claude/skills";
const AGENTS_DIR = ".claude/agents";
// skill のフォルダそのものの項目。
const SKILL_FOLDER = /^\.claude\/skills\/[^/]+$/;

// 拡張の設定のファイル(リポジトリの拡張は `.claude/settings.json`、プロダクトの拡張は `settings.json`)のうち、読むのは permissions の allow と deny だけ。
// hooks は読まない。env と model は、接続先や認証を書き換えられるので読まない。
// zod は知らないキーを捨てるので、ほかのキーは読んだ結果に残らない。
// 規則は1つずつ確かめるので、ここでは中身を問わない。
export const permissionsSettingsSchema = z.object({
  permissions: z
    .object({
      allow: z.array(z.unknown()).default([]),
      deny: z.array(z.unknown()).default([]),
    })
    .default({ allow: [], deny: [] }),
});

// 本体の設定と、書いた設定の読み戻しの形。規則はすべて、エージェントが受け付ける形でなければならない。
// `claude -p` は、検証を通らない設定を黙ってまるごと無視するので、deny が効かなくなる。
const permissionRule = z.string().refine(isValidPermissionRule);
const permissionsSchema = z.object({
  allow: z.array(permissionRule),
  deny: z.array(permissionRule),
});
const bundledSettingsSchema = z.object({ permissions: permissionsSchema });
const writtenSettingsSchema = z.object({
  permissions: permissionsSchema,
  attribution: z.object({ commit: z.string(), pr: z.string() }),
  disableSkillShellExecution: z.literal(true),
});
const writtenNoHooksSettingsSchema = writtenSettingsSchema.extend({
  disableAllHooks: z.literal(true),
});
const writtenDenyToolsSettingsSchema = writtenSettingsSchema.extend({
  hooks: z.object({
    PreToolUse: z.tuple([
      z.object({
        matcher: z.literal("*"),
        hooks: z.tuple([
          z.object({ type: z.literal("command"), command: z.string() }),
        ]),
      }),
    ]),
  }),
});

const writtenReadGuardSettingsSchema = writtenSettingsSchema.extend({
  hooks: z.object({
    PreToolUse: z.tuple([
      z.object({
        matcher: z.literal("*"),
        hooks: z.tuple([
          z.object({
            type: z.literal("command"),
            command: z.string(),
            timeout: z.number(),
            onFailure: z.literal("block"),
          }),
        ]),
      }),
    ]),
  }),
});

// 読む道具だけを通すフックを、諦めるまでの秒数。過ぎたら、呼び出しは止まる(`onFailure`)。負荷が高いときも、Bun の起動が間に合う長さにする。
const READ_GUARD_TIMEOUT_SECONDS = 30;

// 読む道具だけを通すフックのコマンド。`dir` は、スクリプトを書いた `ext/` の絶対パス。
// - `ext/` に移ってから Bun を起こす。フックは作業のフォルダで動き、Bun はそこの `bunfig.toml` を読む。PR が書いた `preload` のコードを、動かさないため
// - Bun は、サーバーを動かしているものを、絶対パスで起こす。`PATH` の探し方に頼らないため
// - 移れないか、Bun を起こせないか、スクリプトが倒れたら、2 で終わる。0 と 2 のほかの終わりは、`onFailure` だけが止めるため
function readGuardCommand(dir: string): string {
  const script = [
    process.execPath,
    join(dir, READ_GUARD_SCRIPT_FILE),
    ...GUARDED_READ_TOOLS,
  ].map(shellWord);
  return `cd ${shellWord(dir)} && ${script.join(" ")} || exit 2`;
}

// どの道具の呼び出しも断る、`PreToolUse` のフックの答え。許可のモードが `bypassPermissions` でも、`deny` は効く。
// 同じ呼び出しに別のフックが `allow` を返しても、`deny` が勝つ(claude 2.1.353 で、plugin のフックの `allow` と、設定の中の `allow` の前後に置いた場合を確かめた)。
const DENY_TOOLS_DECISION = JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason:
      "No tool may be called in this launch. Answer in text only.",
  },
});

// 答えは、標準出力に1行で書く。答えに単引用符を含まないので、そのまま囲める。
// `onFailure` は付けない。設定を書くときには claude の版が分からず、古い版は、知らない項目のある設定をまるごと無視しうるため。
// `echo` はシェルの組み込みなので、起動の失敗は、ほぼない。
const DENY_TOOLS_COMMAND = `echo '${DENY_TOOLS_DECISION}'`;

// z.record は `__proto__` のキーを黙って捨てるので使わない。捨てたことを記録に残すため、キーはそのまま読む。
export const mcpConfigSchema = z.object({
  mcpServers: z
    .custom<Record<string, unknown>>(
      (value) =>
        typeof value === "object" && value !== null && !Array.isArray(value),
    )
    .default({}),
});

// `Object.prototype` を汚す、または取り違えさせる名前。MCP サーバーの名前として受け付けない。
const DANGEROUS_SERVER_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

// 本体の指示のファイルと、届け先。並びの順につないで渡す。
// 前のファイルの決まりを指す文(「上の区切り」など)があるので、広い届け先のものを先に置く。
const FACTORY_INSTRUCTION_FILES = [
  { name: "instructions.md", audience: "read" },
  { name: "instructions-github.md", audience: "github" },
  { name: "instructions-work.md", audience: "work" },
] as const satisfies readonly Omit<InstructionFile, "content">[];

// 本体の Markdown を、エージェントに渡す文として読む。指示の隣に書いた理由は、渡さない。
async function readBundledMarkdown(file: string): Promise<string> {
  return removeInstructionNotes(await Bun.file(file).text(), file);
}

// 本体の手法のファイルを読む。拡張と同じ決まりに合わなければ、例外にして、起動のときに気づく。
async function readBundledMethods(dir: string): Promise<MethodFile[]> {
  return Promise.all(
    readdirSync(dir)
      // macOS が置く `.DS_Store` で、起動が止まらないようにする。
      .filter((name) => !name.startsWith("."))
      .toSorted()
      .map(async (name) => {
        const file = {
          name,
          content: await readBundledMarkdown(join(dir, name)),
        };
        const problem = methodProblem(file);
        if (problem !== undefined) {
          throw new Error(`The bundled method ${name} is invalid: ${problem}`);
        }
        return file;
      }),
  );
}

/**
 * 本体のファイルを読む。
 *
 * @param stageDir 本体のフォルダ。skill は、その下の `skills/<名前>/SKILL.md` に置く。
 * @returns 初期設定でないタスクに渡す本体、初期設定のタスクに渡す本体、PR のテンプレート。
 * @throws 読めないファイルか、書き方を誤った理由のコメントがあるとき。
 */
export async function loadFactoryFiles(stageDir: string): Promise<{
  readonly ordinary: StageExtensions;
  readonly setup: StageExtensions;
  readonly prTemplate: string;
}> {
  const setupSkill: NamedItem = {
    name: SETUP_SKILL_NAME,
    source: join(stageDir, "skills", SETUP_SKILL_NAME),
  };
  const [instructions, prTemplate, settingsText, methods] = await Promise.all([
    Promise.all(
      FACTORY_INSTRUCTION_FILES.map(async (file) => ({
        ...file,
        content: await readBundledMarkdown(join(stageDir, file.name)),
      })),
    ),
    readBundledMarkdown(join(stageDir, "pr-template.md")),
    Bun.file(join(stageDir, "settings.json")).text(),
    readBundledMethods(join(stageDir, METHODS_DIR)),
    // 書き出すときは、フォルダを写す。ここでは、読めることだけを確かめる。
    Bun.file(join(setupSkill.source, "SKILL.md")).text(),
  ]);
  // 書き方を誤った理由のコメントに、書き出すときでなく、起動のときに気づく。
  for (const file of markdownFiles(setupSkill.source)) {
    await readBundledMarkdown(file);
  }
  // 本体のファイルなので、読めなければ例外にして、起動のときに気づく。
  const settings = bundledSettingsSchema.parse(JSON.parse(settingsText));
  const ordinary: StageExtensions = {
    stage: "factory",
    sha: null,
    instructions,
    skills: [],
    agents: [],
    mcpServers: {},
    allow: settings.permissions.allow,
    deny: settings.permissions.deny,
    methods,
    // GitHub を読む MCP サーバーは、実行ごとに中身が決まるので、ここでは名前だけを予約する。
    // 後の段が同じ名前のサーバーを持って、本体のサーバーを置き換えないようにするため。
    reserved: [AGENT_GITHUB_SERVER_NAME],
    skipped: [],
  };
  return {
    ordinary,
    // 初期設定のタスクにだけ、初期設定の skill を足す。名前は予約するので、後の段は置き換えられない。
    setup: {
      ...ordinary,
      skills: [setupSkill],
      reserved: [...ordinary.reserved, SETUP_SKILL_NAME],
    },
    prTemplate,
  };
}

const FACTORY_FILES = await loadFactoryFiles(FACTORY_STAGE_DIR);

/**
 * ファクトリーの本体。afktory に同梱したファイルから作る。
 * 初期設定でないタスクに渡す。skill は持たない。
 */
export const FACTORY_STAGE: StageExtensions = FACTORY_FILES.ordinary;

/**
 * 初期設定のタスクに渡す本体。`FACTORY_STAGE` に、本体の初期設定の skill を足し、その名前を予約したもの。
 */
export const FACTORY_SETUP_STAGE: StageExtensions = FACTORY_FILES.setup;

/**
 * 本体の PR のテンプレート。PR の本文の骨組みに、いつも使う。
 */
export const FACTORY_PR_TEMPLATE: string = FACTORY_FILES.prTemplate;

// 本体のシェルのファイル。実行ごとに `ext/` へ写す。
const FACTORY_SHELL_ENV: string = await Bun.file(
  join(FACTORY_STAGE_DIR, SHELL_ENV_FILE),
).text();

// 本体の、読む道具だけを通すフックのスクリプト。実行ごとに `ext/` へ写す。
const FACTORY_READ_GUARD: string = await Bun.file(
  join(FACTORY_STAGE_DIR, READ_GUARD_SCRIPT_FILE),
).text();

// 読めずに捨てた部品の理由。`path` は、リポジトリ直下からのパス。
function ignoredNote(path: string): string {
  return `${path}: ignored because it is not valid JSON of the expected shape`;
}

// JSON のファイルを読んで検証する。ないときは黙って undefined を返す。
// JSON でないか形が合わないときは、理由を `skipped` に足して undefined を返す。
async function readJsonFile<T>(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  path: string,
  schema: z.ZodType<T>,
  skipped: string[],
): Promise<T | undefined> {
  const text = await git.readFile(fullName, sha, path);
  if (text === undefined) return undefined;
  const parsed = parseJson(text, schema);
  if (parsed === undefined) skipped.push(ignoredNote(path));
  return parsed;
}

// JSON の文面を読んで、形を確かめる。JSON でないか形が合わなければ undefined を返す。
function parseJson<T>(text: string, schema: z.ZodType<T>): T | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

// 規則を1つずつ確かめ、合うものだけを返す。合わないものは、理由を `skipped` に足す。
// 1つの悪い規則で、ほかの規則まで捨てないため。
function validRules(
  rules: readonly unknown[],
  list: "allow" | "deny",
  skipped: string[],
): string[] {
  const valid: string[] = [];
  for (const rule of rules) {
    if (typeof rule === "string" && isValidPermissionRule(rule)) {
      valid.push(rule);
    } else {
      skipped.push(
        `.claude/settings.json: dropped the invalid permissions.${list} rule ${truncate(JSON.stringify(rule))}`,
      );
    }
  }
  return valid;
}

// 長い規則で記録が膨らまないよう、先頭だけを残す。
function truncate(text: string): string {
  return text.length > MAX_NOTE_VALUE
    ? `${text.slice(0, MAX_NOTE_VALUE)}...`
    : text;
}

// `pattern` に合うファイルの、最初の括弧の部分を返す。合わない項目は捨てる。
// 合っても、シンボリックリンクとサブモジュールは読まずに、理由を `skipped` に足す。
// シンボリックリンクは、中身の代わりに指す先のパスが読めてしまい、サブモジュールは中身を読めないため。
function namesMatching(
  entries: readonly TreeEntry[],
  pattern: RegExp,
  skipped: string[],
): readonly string[] {
  return entries.flatMap((entry) => {
    const name = pattern.exec(entry.path)?.[1];
    if (name === undefined) return [];
    if (entry.kind === "file") return [name];
    skipped.push(notFileNote(entry));
    return [];
  });
}

function notFileNote(entry: TreeEntry): string {
  const what = entry.kind === "symlink" ? "a symbolic link" : "a submodule";
  return `${entry.path}: ignored because it is ${what}`;
}

// skill のフォルダそのものが、シンボリックリンクかサブモジュールなら、理由を `skipped` に足す。
// `SKILL.md` を探す決まりでは見つからず、黙って抜けるので、捨てたことを残す。
function noteSkillLinks(entries: readonly TreeEntry[], skipped: string[]) {
  for (const entry of entries) {
    if (entry.kind !== "file" && SKILL_FOLDER.test(entry.path)) {
      skipped.push(notFileNote(entry));
    }
  }
}

// 渡せない skill とサブエージェントを除く。理由は、`skipped` に足す。
// 渡すファイルは、ファクトリーが作り直す(`normaliseFrontmatter`)。ここでは、作り直せるかを確かめ、捨てるキーの名前を残す。
// frontmatter に `hooks` や `mcpServers` を持てると、道具の呼び出しの外で、ホストのコマンドやサーバーが動くため。
// 読めないものも、作り直せないので、除く。
async function passableParts(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  kind: PartKind,
  items: readonly NamedItem[],
  fileOf: (item: NamedItem) => string,
  skipped: string[],
): Promise<NamedItem[]> {
  const checks = await Promise.all(
    items.map(async (item) => {
      const path = fileOf(item);
      const text = await git.readFile(fullName, sha, path);
      if (text === undefined) {
        return {
          item,
          kept: false,
          notes: [`${path}: ignored because its content could not be read`],
        };
      }
      const result = normaliseFrontmatter(kind, text, item.name);
      if (!result.ok) {
        return {
          item,
          kept: false,
          notes: [`${path}: ignored because ${result.reason}`],
        };
      }
      return {
        item,
        kept: true,
        notes: droppedKeysNotes(path, result.dropped),
      };
    }),
  );
  const kept: NamedItem[] = [];
  for (const { item, kept: passes, notes } of checks) {
    if (passes) kept.push(item);
    skipped.push(...notes);
  }
  return kept;
}

// 捨てたキーの名前を、1つの理由の文にする。捨てたキーがなければ、文はない。
function droppedKeysNotes(path: string, dropped: readonly string[]): string[] {
  return dropped.length === 0
    ? []
    : [`${path}: ignored frontmatter keys: ${describeDroppedKeys(dropped)}`];
}

// 指示のファイルを読んだ結果。読めたファイルか、読まずに捨てた理由。
type InstructionRead =
  { readonly file: InstructionFile } | { readonly note: string };

// 指示のファイルの、読まなかった取り込みの件数を、1つの理由の文にする。取り込みがなければ、文はない。
// 記録は公開の PR にも出るので、手元のフォルダの名前を含みうる、取り込む先のパスは書かない。
function importsNotes(file: InstructionFile): string[] {
  const count = countInstructionImports(file.content);
  return count === 0
    ? []
    : [`${file.name}: ignored imports of other files: ${count}`];
}

// 木の項目から、`name` と大文字と小文字を区別せずに一致するものを1つ選ぶ。
// 綴りだけが違う項目が複数あれば、綴りが一致するものを先に、なければパスの順で最初のものを選ぶ。
function pickInstructionEntry(
  entries: readonly TreeEntry[],
  name: string,
): TreeEntry | undefined {
  const lower = name.toLowerCase();
  const same = entries.filter((entry) => entry.path.toLowerCase() === lower);
  return (
    same.find((entry) => entry.path === name) ??
    same.toSorted(
      (a, b) => Number(a.path > b.path) - Number(a.path < b.path),
    )[0]
  );
}

// シンボリックリンクの指す先を、リンクのあるフォルダからの相対で、リポジトリ直下からのパスにする。
// 絶対パスと、リポジトリの外へ出る先は、読めないので undefined を返す。
function resolveLinkTarget(
  linkPath: string,
  target: string,
): string | undefined {
  if (target.startsWith("/")) return undefined;
  const resolved = posix.normalize(posix.join(posix.dirname(linkPath), target));
  const escapes = resolved === ".." || resolved.startsWith("../");
  return escapes || resolved === "." ? undefined : resolved;
}

// 指示のファイルを1つ読む。
// シンボリックリンクは、指す先が、リポジトリの中の通常のファイルなら、1段だけたどり、その中身をリンクの名前で返す。
// それ以外の指す先(連鎖、絶対パス、外へ出る先、ないもの、フォルダ)と、サブモジュールは、読まずに理由を返す。
// シンボリックリンクの blob は、中身の代わりに指す先のパスが読めてしまうため、そのまま使わない。
async function readInstructionEntry(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  entry: TreeEntry,
  kinds: ReadonlyMap<string, TreeEntry["kind"]>,
): Promise<InstructionRead> {
  if (entry.kind === "submodule") return { note: notFileNote(entry) };
  let source = entry.path;
  if (entry.kind === "symlink") {
    const target = await git.readFile(fullName, sha, entry.path);
    const resolved =
      target === undefined ? undefined : resolveLinkTarget(entry.path, target);
    if (resolved === undefined || kinds.get(resolved) !== "file") {
      return {
        note: `${entry.path}: ignored because it is a symbolic link that does not point at a file in the repository`,
      };
    }
    source = resolved;
  }
  const content = await git.readFile(fullName, sha, source);
  return content === undefined
    ? { note: `${entry.path}: ignored because its content could not be read` }
    : { file: { name: entry.path, content } };
}

// リポジトリの指示を、Claude Code が既定で読むとおりに読む。
// ルートの `CLAUDE.md` と `.claude/CLAUDE.md` は、あれば両方を、この順で読む。
// ルートの `AGENTS.md` は、その2つのどちらも読めるファイルとしてないときだけ読む。
// 名前は、`existingInstructionPath` と同じに、大文字と小文字を区別せずに、追跡しているパスから探す。`@path` の取り込みは広げない。
// 木は `listFiles` で1回だけ読む。ルートと `.claude/` の項目だけを列挙する呼び出しが、ポートにないため。
async function readInstructionFiles(
  git: GitWorkspace,
  fullName: string,
  sha: string,
): Promise<{
  readonly files: readonly InstructionFile[];
  readonly skipped: readonly string[];
}> {
  const entries = await git.listFiles(fullName, sha, "");
  const kinds = new Map(entries.map((entry) => [entry.path, entry.kind]));
  const read = async (name: string): Promise<InstructionRead[]> => {
    const entry = pickInstructionEntry(entries, name);
    return entry === undefined
      ? []
      : [await readInstructionEntry(git, fullName, sha, entry, kinds)];
  };
  const results = (
    await Promise.all([read(CLAUDE_MD_PATH), read(DOT_CLAUDE_MD_PATH)])
  ).flat();
  const claude = results.filter((result) => "file" in result);
  // CLAUDE.md が読めなかったときは、`AGENTS.md` を読む。捨てた理由は残す。
  const all =
    claude.length > 0 ? results : [...results, ...(await read(AGENTS_MD_PATH))];
  return {
    files: all.flatMap((result) => ("file" in result ? [result.file] : [])),
    skipped: all.flatMap((result) =>
      "note" in result ? [result.note] : importsNotes(result.file),
    ),
  };
}

// 渡せない手法のファイルの、記録に残す理由。
const METHOD_PROBLEM_NOTES: Readonly<Record<MethodProblem, string>> = {
  unknown_method: "it is not the name of a method file that can be replaced",
  method_too_long: "it is longer than a method file may be",
};

/**
 * 空白だけの手法のファイルを、渡さなかった理由の文を作る。プロダクトの拡張も、同じ文を使う。
 *
 * @param path 拡張のリポジトリの直下からのパス。
 * @returns 記録の `skipped` に残す文。
 */
export function blankMethodNote(path: string): string {
  return `${path}: ignored because it is blank, so the method is not replaced`;
}

// 手法のフォルダとして読めない項目の、理由の文を作る。関わりのない項目と、読める手法のファイルには、undefined を返す。
// 名前の大文字と小文字の違いと、フォルダそのもののリンクは、黙って効かないので、捨てたことを残す。
function methodsFolderNote(entry: TreeEntry, dir: string): string | undefined {
  const folder = entry.path.split("/").slice(0, 2).join("/");
  if (foldName(folder) !== foldName(dir)) return undefined;
  if (folder !== dir) {
    return `${folder}: ignored because the folder must be named ${dir}`;
  }
  if (entry.path !== folder) return undefined;
  return entry.kind === "file"
    ? `${folder}: ignored because it is a file, not a folder`
    : notFileNote(entry);
}

/** リポジトリの手法のファイルと、渡さなかったものの理由。 */
type MethodRead = {
  readonly files: readonly MethodFile[];
  readonly skipped: readonly string[];
};

// リポジトリの手法のファイルを読む。新しい名前のフォルダに、渡せるものも理由を残すものもなければ、前の名前のフォルダを読む。
async function readRepositoryMethods(
  git: GitWorkspace,
  fullName: string,
  sha: string,
): Promise<MethodRead> {
  const read = await readMethodsIn(git, fullName, sha, REPOSITORY_METHODS_DIR);
  return read.files.length + read.skipped.length > 0
    ? read
    : readMethodsIn(git, fullName, sha, FORMER_REPOSITORY_METHODS_DIR);
}

// 1つのフォルダの手法のファイルを読む。渡せないものは捨てて、理由を残す。前の段のものが、そのまま使われる。
async function readMethodsIn(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  dir: string,
): Promise<MethodRead> {
  const read = async (
    entry: TreeEntry,
  ): Promise<{ readonly file: MethodFile } | { readonly note: string }> => {
    if (entry.kind !== "file") return { note: notFileNote(entry) };
    const content = await git.readFile(fullName, sha, entry.path);
    if (content === undefined) {
      return {
        note: `${entry.path}: ignored because its content could not be read`,
      };
    }
    const name = entry.path.slice(dir.length + 1);
    const file = { name, content: dropInstructionNotes(content) };
    const problem = methodProblem(file);
    if (problem !== undefined) {
      return {
        note: `${entry.path}: ignored because ${METHOD_PROBLEM_NOTES[problem]}`,
      };
    }
    return isBlankMethod(file)
      ? { note: blankMethodNote(entry.path) }
      : { file };
  };
  const entries = await git.listFiles(fullName, sha, posix.dirname(dir));
  const results = await Promise.all(
    entries.filter((entry) => entry.path.startsWith(`${dir}/`)).map(read),
  );
  const folderNotes = new Set(
    entries.flatMap((entry) => methodsFolderNote(entry, dir) ?? []),
  );
  return {
    files: results.flatMap((result) => ("file" in result ? [result.file] : [])),
    skipped: [
      ...folderNotes,
      ...results.flatMap((result) => ("note" in result ? [result.note] : [])),
    ],
  };
}

/**
 * リポジトリの拡張を、着手のコミットの時点から読む。
 *
 * 読むのは、指示のファイル、`.claude/skills/<name>/`、`.claude/agents/<name>.md`、`.mcp.json` の `mcpServers`、`.claude/settings.json` の `permissions.allow` と `permissions.deny`、`.afktory/methods/<name>.md` だけ。
 * 指示のファイルは、ルートの `CLAUDE.md` と `.claude/CLAUDE.md`(あれば両方)で、どちらも読めないときだけルートの `AGENTS.md`(`readInstructionFiles`)。
 * 名前は大文字と小文字を区別せずに探し、指す先がリポジトリの中の通常のファイルであるシンボリックリンクは、1段だけたどる。たどれないものは読まず、警告を残す。
 * 入れ子の指示のファイル、指示の `@path` の取り込み、`settings.json` のほかのキーは読まない。取り込みは、読まなかった件数を警告に残す。
 * 読めない JSON は、その部品がないものとして扱い、警告を残す。
 * skill は `SKILL.md` があるフォルダだけを数える。ないものを数えると、`system/init` に現れず食い違いになるため。
 * シンボリックリンクとサブモジュールの skill とサブエージェントは読まず、警告を残す。
 * skill とサブエージェントの frontmatter は、渡すキーだけを選んで、ファクトリーが作り直す(`normaliseFrontmatter`)。
 * 作り直せない部品は、読まず、警告を残す。渡さないキーは、捨てて、名前を警告に残す。
 *
 * `.mcp.json` のサーバーのうち、このファクトリー自身の入口(ループバックのこのサーバー。パスは問わない)を指すものは渡さない。
 * リポジトリに「プロジェクトの範囲」で登録されていると、その作業のフォルダのエージェントが、ファクトリーを操作するツールを持ってしまうため。
 *
 * @param git 複製を読む `GitWorkspace`。先に `sync` してあること。
 * @param fullName GitHub の `owner/name`。
 * @param sha 読む時点のコミット。
 * @param factoryPorts このファクトリーが待ち受けているポート。ここに並ぶポートのループバックを指すサーバーを、渡さない。
 * @returns リポジトリの拡張。
 */
export async function readRepositoryStage(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  factoryPorts: readonly number[],
): Promise<StageExtensions> {
  const skipped: string[] = [];
  const [instructionRead, skillFiles, agentFiles, mcp, settings, methodRead] =
    await Promise.all([
      readInstructionFiles(git, fullName, sha),
      git.listFiles(fullName, sha, SKILLS_DIR),
      git.listFiles(fullName, sha, AGENTS_DIR),
      readJsonFile(git, fullName, sha, ".mcp.json", mcpConfigSchema, skipped),
      readJsonFile(
        git,
        fullName,
        sha,
        ".claude/settings.json",
        permissionsSettingsSchema,
        skipped,
      ),
      readRepositoryMethods(git, fullName, sha),
    ]);
  skipped.push(...instructionRead.skipped, ...methodRead.skipped);
  noteSkillLinks(skillFiles, skipped);
  const skills = await passableParts(
    git,
    fullName,
    sha,
    "skill",
    namesMatching(
      skillFiles,
      /^\.claude\/skills\/([^/]+)\/SKILL\.md$/,
      skipped,
    ).map((name) => ({ name, source: `${SKILLS_DIR}/${name}` })),
    (item) => `${item.source}/SKILL.md`,
    skipped,
  );
  const agents = await passableParts(
    git,
    fullName,
    sha,
    "agent",
    namesMatching(agentFiles, /^\.claude\/agents\/([^/]+)\.md$/, skipped).map(
      (name) => ({ name, source: `${AGENTS_DIR}/${name}.md` }),
    ),
    (item) => item.source,
    skipped,
  );
  return {
    stage: "repository",
    sha,
    instructions: instructionRead.files,
    skills,
    agents,
    mcpServers: safeServers(
      mcp?.mcpServers ?? {},
      skipped,
      factoryPorts,
      ".mcp.json",
    ),
    allow: validRules(settings?.permissions.allow ?? [], "allow", skipped),
    deny: validRules(settings?.permissions.deny ?? [], "deny", skipped),
    methods: methodRead.files,
    reserved: [],
    skipped,
  };
}

// ループバックのホスト名。`URL` は、大文字を小文字にし、IPv4 の別の書き方(10進など)を `127.0.0.1` にそろえる。
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

// サーバーの設定が、このファクトリー自身を指す URL を持つか。
// `url` が文字列で、URL として読め、ループバックのホストで、ポートがファクトリーのものなら、そうである。
// パスは問わない。ポートを省いた URL は、http と https の既定のポートとして読む。
// コマンドで起動して間接に指すもの(`npx mcp-remote <URL>` など)は、見分けられない。
function pointsAtFactory(
  server: unknown,
  factoryPorts: readonly number[],
): boolean {
  if (typeof server !== "object" || server === null) return false;
  const url: unknown = Reflect.get(server, "url");
  if (typeof url !== "string") return false;
  const parsed = URL.parse(url);
  if (parsed === null) return false;
  // 末尾の `.` は、同じホストを指す別の書き方なので、外して比べる。
  const hostname = parsed.hostname.replace(/\.$/, "");
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  return LOOPBACK_HOSTNAMES.has(hostname) && factoryPorts.includes(port);
}

/**
 * 渡さないサーバーを除く。除いたものは、理由を `skipped` に足す。
 *
 * 危ない名前のサーバーと、ファクトリー自身を指すサーバーを除く。
 * 非同期の読み取りがすべて終わった後で呼ぶと、`skipped` の並びは、いつも MCP、allow、deny の順になる。
 *
 * @param servers 設定のファイルの `mcpServers`。
 * @param skipped 除いた理由を足す先。
 * @param factoryPorts このファクトリーが待ち受けているポート。
 * @param file 理由に書く、設定のファイルのパス。
 * @returns 渡すサーバー。
 */
export function safeServers(
  servers: Readonly<Record<string, unknown>>,
  skipped: string[],
  factoryPorts: readonly number[],
  file: string,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(servers)) {
    if (DANGEROUS_SERVER_NAMES.has(name)) {
      skipped.push(
        `${file}: dropped the MCP server named ${JSON.stringify(name)}`,
      );
    } else if (pointsAtFactory(value, factoryPorts)) {
      skipped.push(
        `${file}: dropped the MCP server named ${JSON.stringify(name)} because it points at this factory`,
      );
    } else {
      safe[name] = value;
    }
  }
  return safe;
}

// 部品の中身を読む、段のリポジトリとコミット。本体の部品は同梱したファイルなので、元を持たない。
// 本体にサブエージェントを持たせるときは、同梱したフォルダから写す書き方を足す。
function sourceOf(
  sources: ExtensionSources,
  stage: ExtensionStage,
  label: string,
): ExtensionSource {
  const source = stage === "product" ? sources.product : sources.repository;
  if (stage === "factory" || source === null) {
    throw new Error(
      `Cannot read ${label} from the ${stage} stage: it has no source repository`,
    );
  }
  return source;
}

// フォルダの下のすべての通常のファイルの、フォルダからの相対パス(`/` 区切り)。シンボリックリンクはたどらず、数えない。
function regularFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(dir, relative), {
      withFileTypes: true,
    })) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk("");
  return files;
}

// フォルダの下のすべての Markdown のファイルのパス。
function markdownFiles(dir: string): string[] {
  return regularFiles(dir)
    .filter((path) => path.toLowerCase().endsWith(".md"))
    .map((path) => join(dir, path));
}

// 書き出したフォルダが、コミットの木のフォルダと同じかを確かめる。違う最初のパス(名前の順)を返す。同じなら undefined。
// `git archive` は、フォルダの中の `.gitattributes` に従い、ファイルを黙って落とすか(`export-ignore`)、中身を変える(`text` と `eol` の変換)。
// 木の名前で書き出すので、`export-subst` は働かない。
// 比べるのは、木にある通常のファイルの一覧と、書き出した通常のファイルの一覧である。
// `content` が真なら、中身も比べる。信頼する段(プロダクトの拡張)の、小さなフォルダのためで、信頼しない段では一覧だけにする。
// 中身は、バイトで比べる。書き出したファイルの git の blob の ID を求め、木の項目の ID と合わせる(`gitBlobId`)。
// 文字列への復号を通さないので、復号すると同じに見える、バイトだけの違いも見つかる。
async function exportDifference(
  git: GitWorkspace,
  source: ExtensionSource,
  dir: string,
  dest: string,
  content: boolean,
): Promise<string | undefined> {
  const tree = (await git.listFiles(source.fullName, source.sha, dir))
    .filter((entry) => entry.kind === "file")
    .map((entry) => ({ ...entry, path: entry.path.slice(dir.length + 1) }));
  const written = new Set(regularFiles(dest));
  const expected = new Set(tree.map((entry) => entry.path));
  const missing = tree.filter((entry) => !written.has(entry.path));
  const extra = [...written].filter((path) => !expected.has(path));
  const [first] = [...missing.map((entry) => entry.path), ...extra].sort();
  if (first !== undefined || !content) return first;
  for (const entry of tree.toSorted(
    (a, b) => Number(a.path > b.path) - Number(a.path < b.path),
  )) {
    const bytes = await Bun.file(join(dest, entry.path)).bytes();
    if (gitBlobId(bytes, entry.oid.length) !== entry.oid) return entry.path;
  }
  return undefined;
}

// 本体の skill は、同梱したフォルダを plugin に写し、Markdown だけを、理由のコメントを除いた文で書き直す。
// 起動のときに読めると確かめた本体のファイルなので、写せなければ例外にして、実行を止める。捨てて進めない。
// 捨てると、初期設定の仕事が、手順なしで始まってしまう。
function copyBundledSkill(
  pluginDir: string,
  item: MergedExtensions["skills"][number],
): void {
  const dest = join(pluginDir, "skills", item.name);
  cpSync(item.source, dest, { recursive: true });
  for (const file of markdownFiles(dest)) {
    writeFileSync(
      file,
      removeInstructionNotes(readFileSync(file, "utf8"), file),
    );
  }
}

// skill のフォルダは、実行ビットとバイナリとシンボリックリンクを保って、そのまま書き出す。
// 書き出した後に `SKILL.md` が読めるファイルでなければ、フォルダを消して捨てる。理由を返す。
// 外へ出るシンボリックリンクは取り出さず、サブモジュールは空のフォルダになるため。
async function writeSkill(
  sources: ExtensionSources,
  pluginDir: string,
  item: MergedExtensions["skills"][number],
): Promise<string | undefined> {
  if (item.stage === "factory") {
    copyBundledSkill(pluginDir, item);
    return undefined;
  }
  const source = sourceOf(sources, item.stage, `skill ${item.name}`);
  const dest = join(pluginDir, "skills", item.name);
  await sources.git.exportDirectory(
    source.fullName,
    source.sha,
    item.source,
    dest,
  );
  if (!statSync(join(dest, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) {
    rmSync(dest, { recursive: true, force: true });
    return `${item.source}: ignored because its SKILL.md could not be extracted`;
  }
  const difference = await exportDifference(
    sources.git,
    source,
    item.source,
    dest,
    item.stage === "product",
  );
  if (difference !== undefined) {
    rmSync(dest, { recursive: true, force: true });
    return `${item.source}: ignored because its export differs from the tree at ${difference}`;
  }
  if (item.stage === "product") return undefined;
  const note = await replaceSkillFile(sources.git, source, item, dest);
  if (note !== undefined) rmSync(dest, { recursive: true, force: true });
  return note;
}

// フォルダの下の、名前を `foldName` にかけると `folded` になる、すべての項目の、フォルダからの相対パス。
// ファイルのほか、フォルダとシンボリックリンクも数える。名前の綴りと、置き場所の違いで、同じ名前に見える項目を、すべて見つけるため。
function pathsFoldingTo(dir: string, folded: string): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(dir, relative), {
      withFileTypes: true,
    })) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (foldName(entry.name) === folded) found.push(path);
      if (entry.isDirectory()) walk(path);
    }
  };
  walk("");
  return found;
}

// 信頼しない段の skill の `SKILL.md` を、ファクトリーが作り直したファイルで置き換える。
// `git archive` が書いたファイルは使わない。`.gitattributes` が、チェックしたバイトと違うファイルに書き換えられるため。
// 読むのは、コミットの blob である。置き換える前に、`skill.md` と読める名前の項目が、`SKILL.md` の1つだけであることを確かめる。
// 綴りか置き場所が違う `skill.md` があると、エージェントの読み手が、どれを skill の本体とするか、決められないため。
// 作り直せないか、確かめに通らなければ、理由を返す。
async function replaceSkillFile(
  git: GitWorkspace,
  source: ExtensionSource,
  item: MergedExtensions["skills"][number],
  dest: string,
): Promise<string | undefined> {
  const names = pathsFoldingTo(dest, SKILL_FILE_FOLDED);
  if (names.length !== 1 || names[0] !== "SKILL.md") {
    return `${item.source}: ignored because it has another file whose name is SKILL.md in another spelling or place`;
  }
  const path = `${item.source}/SKILL.md`;
  const text = await git.readFile(source.fullName, source.sha, path);
  if (text === undefined) {
    return `${path}: ignored because its content could not be read`;
  }
  const result = normaliseFrontmatter("skill", text, item.name);
  if (!result.ok) return `${path}: ignored because ${result.reason}`;
  rmSync(join(dest, "SKILL.md"));
  await Bun.write(join(dest, "SKILL.md"), result.text);
  return undefined;
}

// 中身を読めないもの(サブモジュールやシンボリックリンク)は写さずに捨てる。理由を返す。
async function writeAgent(
  sources: ExtensionSources,
  pluginDir: string,
  item: MergedExtensions["agents"][number],
): Promise<string | undefined> {
  const source = sourceOf(sources, item.stage, `agent ${item.name}`);
  const text = await sources.git.readFile(
    source.fullName,
    source.sha,
    item.source,
  );
  if (text === undefined) {
    return `${item.source}: ignored because its content could not be read`;
  }
  const file = join(pluginDir, "agents", `${item.name}.md`);
  // プロダクトの拡張は、信頼するので、そのまま書く。
  if (item.stage === "product") {
    await Bun.write(file, text);
    return undefined;
  }
  // 信頼しない段のファイルは、frontmatter をファクトリーが作り直して書く。
  const result = normaliseFrontmatter("agent", text, item.name);
  if (!result.ok) return `${item.source}: ignored because ${result.reason}`;
  await Bun.write(file, result.text);
  return undefined;
}

// プロダクトの拡張の `hooks/` を、plugin の `hooks/` に、そのまま書き出す。
// plugin に置くので、エージェントは `hooks/hooks.json` を自分で読み、フックのコマンドは `${CLAUDE_PLUGIN_ROOT}/hooks/...` で、同じ場所のスクリプトを呼べる。
// 実行ビットは、`exportDirectory` が保つ。人が1人で書く場所なので、書けなければ、捨てずに実行を止める。
async function writeHooks(
  sources: ExtensionSources,
  pluginDir: string,
): Promise<void> {
  const source = sourceOf(sources, "product", "hooks");
  await sources.git.exportDirectory(
    source.fullName,
    source.sha,
    HOOKS_DIR,
    join(pluginDir, HOOKS_DIR),
  );
  if (
    !statSync(join(pluginDir, HOOKS_FILE), { throwIfNoEntry: false })?.isFile()
  ) {
    throw new ExtensionWriteError(
      "product",
      `${HOOKS_FILE}: could not be extracted`,
    );
  }
  // `hooks/` の中の `.gitattributes` が、スクリプトを落とすか書き換えると、守りのフックが黙って消える。
  const difference = await exportDifference(
    sources.git,
    source,
    HOOKS_DIR,
    join(pluginDir, HOOKS_DIR),
    true,
  );
  if (difference !== undefined) {
    throw new ExtensionWriteError(
      "product",
      `${HOOKS_DIR}: the export differs from the tree at ${difference}`,
    );
  }
}

// 書けずに捨てた skill とサブエージェント。
type Dropped = {
  readonly kind: "skill" | "agent";
  readonly name: string;
  readonly note: string;
};

// 捨てた部品を、記録の部品から除き、理由を `skipped` として足す。
// 捨てるのはリポジトリの拡張の部品だけである(`discard`)ので、リポジトリの拡張のものとして足す。
function writtenRecord(
  merged: MergedExtensions,
  dropped: readonly Dropped[],
  repositorySha: string,
): MergedExtensions["record"] {
  return [
    ...merged.record.filter(
      (entry) =>
        !dropped.some(
          (item) => item.kind === entry.kind && item.name === entry.name,
        ),
    ),
    ...dropped.map((item): MergedExtensions["record"][number] => ({
      kind: "skipped",
      name: item.note,
      stage: "repository",
      sha: repositorySha,
    })),
  ];
}

// 捨てた部品は、`system/init` に現れないので、現れるはずの値からも除く。
function expectedInit(
  merged: MergedExtensions,
  dropped: readonly Dropped[],
): ExpectedInit {
  const written = (kind: Dropped["kind"], items: readonly NamedItem[]) =>
    items
      .map((item) => item.name)
      .filter(
        (name) =>
          !dropped.some((item) => item.kind === kind && item.name === name),
      );
  return {
    tools: ALLOWED_TOOLS,
    // 本体の deny は、設定のファイルにも書く。同じ定義(`FACTORY_STAGE.deny`)から引数にも渡し、2つがずれないようにする。
    disallowedTools: FACTORY_STAGE.deny,
    mcpServers: Object.keys(merged.mcpServers),
    pluginName: AGENT_PLUGIN_NAME,
    skills: written("skill", merged.skills),
    agents: written("agent", merged.agents),
    permissionMode: PERMISSION_MODE,
  };
}

// フォルダの下のすべてのものの、パスから、種類と中身を表す文字列への対応。パスはフォルダからの `/` 区切り。
// ファイルは実行ビットと中身の SHA-256 を、シンボリックリンクは指す先を持つ。たどらずに読む。
// ファイルでもフォルダでもシンボリックリンクでもないもの(名前付きパイプなど)は、読むと止まりうるので、種類だけを持つ。
function fingerprint(dir: string): Map<string, string> {
  const prints = new Map<string, string>();
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(dir, relative), {
      withFileTypes: true,
    })) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      const full = join(dir, path);
      if (entry.isDirectory()) {
        prints.set(path, "directory");
        walk(path);
      } else if (entry.isSymbolicLink()) {
        prints.set(path, `symlink ${readlinkSync(full)}`);
      } else if (entry.isFile()) {
        const mode = (lstatSync(full).mode & 0o7777).toString(8);
        const digest = new Bun.CryptoHasher("sha256")
          .update(readFileSync(full))
          .digest("hex");
        prints.set(path, `file ${mode} ${digest}`);
      } else {
        prints.set(path, "other");
      }
    }
  };
  // フォルダごと消えていれば、中のものがすべて消えたとみなす。
  if (existsSync(dir)) walk("");
  return prints;
}

// 2つの対応で、違うパスのうち、名前の順で最初のもの。
function firstDifference(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string | undefined {
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .find((path) => before.get(path) !== after.get(path));
}

// 大文字と小文字を区別しないファイルシステムでは、綴りだけが違う名前は、同じフォルダとファイルになり、後に書いた部品が先のものを上書きする。
// 重ねる側(`mergeExtensions`)が断るが、書く側も、上書きになる組を書かずに止める。
function assertNoCollisions(merged: MergedExtensions): void {
  const pairs = [
    ...collidingNames(merged.skills.map((item) => item.name)),
    ...collidingNames(merged.agents.map((item) => item.name)),
  ];
  const first = pairs[0];
  if (first !== undefined) {
    throw new Error(
      `Cannot write parts whose names differ only in case or form: ${first[0]} and ${first[1]}`,
    );
  }
}

// 書けなかった部品を、捨てる理由として返す。プロダクトの拡張の部品は、捨てずに実行を止める。
// 人が1人で書く場所なので、黙って抜けると、決まりが消えるため。
function discard(
  stage: ExtensionStage,
  note: string | undefined,
): string | undefined {
  if (note !== undefined && stage === "product") {
    throw new ExtensionWriteError(stage, note);
  }
  return note;
}

/**
 * 拡張のファイルを書く `ExtensionStore` を作る。
 */
export function createExtensionStore(): ExtensionStore {
  return {
    async write(
      runDir,
      merged,
      sources,
      signature,
    ): Promise<WrittenExtensions> {
      assertNoCollisions(merged);
      const { dir, pluginDir } = await writeBaseWithPlugin(
        runDir,
        merged,
        signature,
      );
      const dropped: Dropped[] = [];
      for (const item of merged.skills) {
        const note = discard(
          item.stage,
          await writeSkill(sources, pluginDir, item),
        );
        if (note !== undefined) {
          dropped.push({ kind: "skill", name: item.name, note });
        }
      }
      for (const item of merged.agents) {
        const note = discard(
          item.stage,
          await writeAgent(sources, pluginDir, item),
        );
        if (note !== undefined) {
          dropped.push({ kind: "agent", name: item.name, note });
        }
      }
      // フックは、プロダクトの拡張の段のものだけを写す(`mergeExtensions` が決める)。名前での置き換えはない。
      if (merged.hooks) await writeHooks(sources, pluginDir);
      return written(
        dir,
        expectedInit(merged, dropped),
        writtenRecord(merged, dropped, sources.repository.sha),
      );
    },
    async writeBundled(runDir, merged): Promise<WrittenExtensions> {
      assertBundledOnly(merged);
      assertNoCollisions(merged);
      const { dir, pluginDir } = await writeBaseWithPlugin(
        runDir,
        merged,
        COMMIT_TRAILER,
      );
      for (const item of merged.skills) copyBundledSkill(pluginDir, item);
      return written(dir, expectedInit(merged, []), merged.record);
    },
  };
}

// 本体の同梱のファイルだけで書けるか確かめる。リポジトリから読む部品、サブエージェント、フックを持つ拡張は、元がないので書けない。
// 記録のどの項目も、本体の段のものでなければならない。
// 本体は、サブエージェントとフックを持たない(`copyBundledSkill` の上のコメントを参照)。
function assertBundledOnly(merged: MergedExtensions): void {
  const foreign = [
    ...merged.skills.filter((item) => item.stage !== "factory"),
    ...merged.agents,
  ][0];
  if (foreign !== undefined) {
    throw new Error(
      `Cannot write ${foreign.name} without a source repository: it is not bundled with the factory`,
    );
  }
  if (merged.hooks) {
    throw new Error("Cannot write hooks without a source repository");
  }
  // 指示、MCP サーバー、捨てた部品の記録も、本体の段のものだけを書ける。
  // `writeBase` は、重ねた指示と MCP サーバーを、段を問わずそのまま書くので、記録に本体以外の段があれば、書かずに断る。
  const other = merged.record.find((entry) => entry.stage !== "factory");
  if (other !== undefined) {
    throw new Error(
      `Cannot write ${other.kind} ${other.name} of the ${other.stage} stage without a source repository: only the factory stage is bundled`,
    );
  }
}

// 書いたフォルダの、変わったものを探す手を添えて返す。書き終えた時点の中身を覚える。
function written(
  dir: string,
  expected: ExpectedInit,
  record: MergedExtensions["record"],
): WrittenExtensions {
  const before = fingerprint(dir);
  return {
    dir,
    expected,
    record,
    findChange: async () => firstDifference(before, fingerprint(dir)),
  };
}

// 空にした `ext/` に、指示、設定、MCP の設定と、plugin の宣言を書く。plugin の部品は、呼んだ側が足す。
async function writeBaseWithPlugin(
  runDir: string,
  merged: MergedExtensions,
  signature: string,
): Promise<{ readonly dir: string; readonly pluginDir: string }> {
  const dir = await writeBase(runDir, merged, signature);
  const pluginDir = join(dir, "plugin");
  await Bun.write(
    join(pluginDir, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: AGENT_PLUGIN_NAME }),
  );
  return { dir, pluginDir };
}

// 空にした `ext/` に、指示、シェルのファイル、読む道具だけを通すフックのスクリプト、手法のファイル、設定、MCP の設定を書き、そのフォルダを返す。
// 前の書き込みの skill とサブエージェントが残ると、`system/init` に現れて食い違いになるため、先に空にする。
async function writeBase(
  runDir: string,
  merged: MergedExtensions,
  signature: string,
): Promise<string> {
  const dir = join(runDir, "ext");
  rmSync(dir, { recursive: true, force: true });
  for (const audience of INSTRUCTION_AUDIENCES) {
    await Bun.write(
      join(dir, INSTRUCTION_FILES[audience]),
      merged.instructions[audience],
    );
  }
  await Bun.write(join(dir, SHELL_ENV_FILE), FACTORY_SHELL_ENV);
  await Bun.write(join(dir, READ_GUARD_SCRIPT_FILE), FACTORY_READ_GUARD);
  for (const { name, content } of merged.methods) {
    await Bun.write(join(dir, METHODS_DIR, name), content);
  }
  await writeSettings(dir, merged, signature);
  await Bun.write(
    join(dir, "mcp.json"),
    JSON.stringify({ mcpServers: merged.mcpServers }, null, 2),
  );
  // 読むだけの起動に渡す設定は、GitHub を読むサーバーだけにする。ほかのサーバーは、名前が重ならなくても渡さない。
  await Bun.write(
    join(dir, MCP_READ_ONLY_FILE),
    JSON.stringify(
      {
        mcpServers: Object.fromEntries(
          Object.entries(merged.mcpServers).filter(
            ([name]) => name === AGENT_GITHUB_SERVER_NAME,
          ),
        ),
      },
      null,
      2,
    ),
  );
  return dir;
}

// 設定を4つ書き、読み戻して検証する。形が違えば例外になる。
// 2つ目は、1つ目に `disableAllHooks` だけを足したもの。道具を1つも渡さない起動が使う(`SETTINGS_NO_HOOKS_FILE`)。
// 3つ目は、1つ目に、どの道具の呼び出しも断るフックだけを足したもの。道具を渡したまま、道具を使わせずに答えさせる起動が使う(`SETTINGS_DENY_TOOLS_FILE`)。
// 4つ目は、1つ目に、読む道具だけを通すフックだけを足したもの。動かす起動と同じ道具を渡したまま、読むだけの起動が使う(`SETTINGS_READ_GUARD_FILE`)。
// どの段の設定も、これらのキーを持ち込めない。権限の規則しか読まないため。
async function writeSettings(
  dir: string,
  merged: MergedExtensions,
  signature: string,
): Promise<void> {
  const settings = {
    permissions: { allow: merged.allow, deny: merged.deny },
    // 署名は指示には書かない。二重に付くのを防ぐため。
    attribution: { commit: signature, pr: "" },
    // skill の本文の `` !`コマンド` `` を、動かさない。呼び出されたときに、道具の呼び出しの外で、ホストのコマンドが動くため。
    // どの段の skill にも効く。コマンドを動かすには、プロダクトの拡張のフックを使う。
    disableSkillShellExecution: true,
  };
  for (const [file, content, schema] of [
    [SETTINGS_FILE, settings, writtenSettingsSchema],
    [
      SETTINGS_NO_HOOKS_FILE,
      { ...settings, disableAllHooks: true },
      writtenNoHooksSettingsSchema,
    ],
    [
      SETTINGS_DENY_TOOLS_FILE,
      {
        ...settings,
        hooks: {
          PreToolUse: [
            {
              matcher: "*",
              hooks: [{ type: "command", command: DENY_TOOLS_COMMAND }],
            },
          ],
        },
      },
      writtenDenyToolsSettingsSchema,
    ],
    [
      SETTINGS_READ_GUARD_FILE,
      {
        ...settings,
        hooks: {
          PreToolUse: [
            {
              matcher: "*",
              hooks: [
                {
                  type: "command",
                  command: readGuardCommand(dir),
                  timeout: READ_GUARD_TIMEOUT_SECONDS,
                  // フックの失敗(起動の失敗、時間切れなど)を、呼び出しを止める側に倒す。claude 2.1.295 からある(`supportsReadGuard`)。
                  onFailure: "block",
                },
              ],
            },
          ],
        },
      },
      writtenReadGuardSettingsSchema,
    ],
  ] as const) {
    const path = join(dir, file);
    await Bun.write(path, JSON.stringify(content, null, 2));
    schema.parse(JSON.parse(await Bun.file(path).text()));
  }
}
