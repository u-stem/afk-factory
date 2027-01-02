import { posix } from "node:path";

import { z } from "zod";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import {
  foldName,
  HOOKS_DIR,
  HOOKS_FILE,
  isValidPermissionRule,
  type NamedItem,
} from "@/server/domain/extension";
import {
  type ExtensionIssue,
  type ExtensionProblem,
  keyShape,
} from "@/server/domain/extension-issue";
import {
  hooksConfigIssues,
  hookScriptIssues,
} from "@/server/domain/hooks-config";
import {
  isBlankMethod,
  type MethodFile,
  methodProblem,
  METHODS_DIR,
} from "@/server/domain/stage-methods";
import {
  blankMethodNote,
  mcpConfigSchema,
  permissionsSettingsSchema,
  safeServers,
} from "@/server/infrastructure/agent/extension-files";
import { dropInstructionNotes } from "@/server/infrastructure/agent/instruction-notes";
import { readSkillHead } from "@/server/infrastructure/agent/skill-head";

const INSTRUCTIONS_PATH = "instructions.md";
const MCP_PATH = "mcp.json";
const SETTINGS_PATH = "settings.json";
const PR_TEMPLATE_PATH = "pr-template.md";
const SKILLS_DIR = "skills";
const AGENTS_DIR = "agents";

// リポジトリの直下で、読むファイルとフォルダの名前。
const KNOWN_ROOT_NAMES = [
  INSTRUCTIONS_PATH,
  MCP_PATH,
  SETTINGS_PATH,
  PR_TEMPLATE_PATH,
  SKILLS_DIR,
  AGENTS_DIR,
  HOOKS_DIR,
  METHODS_DIR,
];

type Entry = { readonly path: string; readonly kind: string };

// 拡張リポジトリの木を読み、見つけた誤りを集める。
type Reading = {
  readonly issues: ExtensionIssue[];
  readonly skipped: string[];
  /**
   * 通常のファイルの中身を読む。
   *
   * @returns 中身。なければ undefined。シンボリックリンクとサブモジュールと、読めないファイルは、誤りに足して undefined を返す。
   */
  text(path: string): Promise<string | undefined>;
  /**
   * JSON のファイルを読んで形を確かめる。なければ undefined。JSON でないか形が合わなければ、誤りに足して undefined を返す。
   *
   * `inspect` は、形を確かめる前に、JSON の値を調べる。返した誤りがあれば、足して undefined を返す。
   * 形の確かめは、知らないキーを黙って捨てるので、捨てると効かなくなるキーを、ここで拾う。
   */
  json<T>(
    path: string,
    schema: z.ZodType<T>,
    inspect: (value: unknown) => readonly ExtensionIssue[],
  ): Promise<T | undefined>;
  /** `dir` の直下の名前ごとに、その下の項目を並べる。木の順に、名前が現れた順で返す。 */
  children(dir: string): Map<string, Entry[]>;
  /** リポジトリの直下の名前を、木の順に、1つずつ返す。フォルダは、中のファイルの数にかかわらず1つ。 */
  rootNames(): Set<string>;
  entry(path: string): Entry | undefined;
  fail(file: string, problem: ExtensionProblem): void;
};

function createReading(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  list: readonly Entry[],
): Reading {
  const entries = new Map(list.map((entry) => [entry.path, entry]));
  const issues: ExtensionIssue[] = [];
  const reading: Reading = {
    issues,
    skipped: [],
    fail: (file, problem) => {
      issues.push({ file, problem });
    },
    entry: (path) => entries.get(path),
    async text(path) {
      const entry = entries.get(path);
      if (entry === undefined) return undefined;
      if (entry.kind === "symlink" || entry.kind === "submodule") {
        reading.fail(path, entry.kind);
        return undefined;
      }
      const text = await git.readFile(fullName, sha, path);
      if (text === undefined) reading.fail(path, "unreadable");
      return text;
    },
    async json(path, schema, inspect) {
      const text = await reading.text(path);
      if (text === undefined) return undefined;
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        reading.fail(path, "not_json");
        return undefined;
      }
      const found = inspect(json);
      for (const issue of found) reading.fail(issue.file, issue.problem);
      if (found.length > 0) return undefined;
      const parsed = schema.safeParse(json);
      if (!parsed.success) reading.fail(path, "invalid_shape");
      return parsed.success ? parsed.data : undefined;
    },
    rootNames() {
      return new Set(
        [...entries.keys()].map((path) => {
          const slash = path.indexOf("/");
          return slash === -1 ? path : path.slice(0, slash);
        }),
      );
    },
    children(dir) {
      const groups = new Map<string, Entry[]>();
      for (const entry of entries.values()) {
        if (!entry.path.startsWith(`${dir}/`)) continue;
        const rest = entry.path.slice(dir.length + 1);
        const slash = rest.indexOf("/");
        const name = slash === -1 ? rest : rest.slice(0, slash);
        const group = groups.get(name);
        if (group === undefined) groups.set(name, [entry]);
        else group.push(entry);
      }
      return groups;
    },
  };
  return reading;
}

// JSON の値が普通のオブジェクトなら、そのキーと値の組。そうでなければ空。
function entriesOf(value: unknown): [string, unknown][] {
  return isObject(value) ? Object.entries(value) : [];
}

// 読むキーの名前と、それと取り違えられる書き方。取り違えは、この一覧にある形だけを数える。推測はしない。
// 大文字と小文字、`-`、`_` だけ違うものと、単数形である。
const PERMISSIONS_FORMS: ReadonlySet<string> = new Set([
  "permissions",
  "permission",
]);
const MCP_SERVERS_FORMS: ReadonlySet<string> = new Set([
  "mcpservers",
  "mcpserver",
]);

// 読むキーの代わりに書かれた、読まれないキーを、誤りにする。読まれないまま、書いた規則やサーバーが、黙って効かなくなるため。
function lookalikeIssues(
  path: string,
  value: unknown,
  known: string,
  forms: ReadonlySet<string>,
): ExtensionIssue[] {
  return entriesOf(value)
    .filter(([key]) => key !== known && forms.has(keyShape(key)))
    .map(([key]) => ({ file: `${path}:${key}`, problem: "misspelled_name" }));
}

// `settings.json` の `permissions` の下に、`allow` と `deny` のほかのキーがあれば、誤りにする。`Deny` のような書き違いで、規則が捨てられるため。
function permissionKeyIssues(value: unknown): ExtensionIssue[] {
  const permissions = entriesOf(value).find(
    ([key]) => key === "permissions",
  )?.[1];
  return entriesOf(permissions)
    .filter(([key]) => key !== "allow" && key !== "deny")
    .map(([key]) => ({
      file: `${SETTINGS_PATH}:permissions.${key}`,
      problem: "invalid_shape",
    }));
}

// 中身を読めない、シンボリックリンクかサブモジュールなら、その種類。
function linkProblem(entry: Entry): "symlink" | "submodule" | undefined {
  return entry.kind === "symlink" || entry.kind === "submodule"
    ? entry.kind
    : undefined;
}

// フォルダのはずの名前に、フォルダでないものがあれば、誤りにする。
function checkFolder(reading: Reading, dir: string): void {
  const entry = reading.entry(dir);
  if (entry === undefined) return;
  reading.fail(dir, linkProblem(entry) ?? "not_a_folder");
}

// 読む名前と、大文字と小文字だけ違う、直下の名前を、誤りにする。読まれないまま、黙って効かなくなるため。
function checkRootSpelling(reading: Reading): void {
  const known = new Map(KNOWN_ROOT_NAMES.map((name) => [foldName(name), name]));
  for (const name of reading.rootNames()) {
    const expected = known.get(foldName(name));
    if (expected !== undefined && expected !== name) {
      reading.fail(name, "misspelled_name");
    }
  }
}

// skill のフォルダを1つ確かめる。`SKILL.md` が通常のファイルとして読めれば、skill にする。
async function readSkill(
  reading: Reading,
  name: string,
  entries: readonly Entry[],
): Promise<(NamedItem & { readonly hooks: boolean }) | undefined> {
  const folder = `${SKILLS_DIR}/${name}`;
  const [only] = entries;
  // フォルダの代わりに、ファイルかシンボリックリンクかサブモジュールが、直に置いてある。
  if (entries.length === 1 && only?.path === folder) {
    reading.fail(
      folder,
      only.kind === "symlink" || only.kind === "submodule"
        ? only.kind
        : "unexpected_entry",
    );
    return undefined;
  }
  // フォルダごと渡すので、どの深さのシンボリックリンクとサブモジュールも、中身を読めない部品として扱う。
  let linked = false;
  for (const entry of entries) {
    const problem = linkProblem(entry);
    if (problem === undefined) continue;
    reading.fail(entry.path, problem);
    linked = true;
  }
  if (linked) return undefined;
  const skillFile = `${folder}/SKILL.md`;
  if (reading.entry(skillFile) === undefined) {
    reading.fail(folder, "missing_skill_file");
    return undefined;
  }
  const text = await reading.text(skillFile);
  if (text === undefined) return undefined;
  const { hooks, personOnly } = readSkillHead(text);
  // エージェントが呼べない skill のフックは、動かない。
  return { name, source: folder, hooks: hooks && !personOnly };
}

// agents/ の項目を確かめる。`agents/<名前>.md` の通常のファイルだけが、サブエージェントである。
async function readAgents(reading: Reading): Promise<NamedItem[]> {
  const agents: NamedItem[] = [];
  const unexpected = new Set<string>();
  for (const [name, entries] of reading.children(AGENTS_DIR)) {
    const path = `${AGENTS_DIR}/${name}`;
    const direct = entries.length === 1 && entries[0]?.path === path;
    const agentName = /^(.+)\.md$/.exec(name)?.[1];
    if (!direct || agentName === undefined) {
      // フォルダの中の項目は、ファイルごとでなく、フォルダを1か所として報告する。
      unexpected.add(path);
    } else if ((await reading.text(path)) !== undefined) {
      agents.push({ name: agentName, source: path });
    }
  }
  for (const path of unexpected) reading.fail(path, "unexpected_entry");
  return agents;
}

// `methods/` の項目を確かめる。差し替えられる名前の、通常のファイルだけが、手法のファイルである。
// 空白だけのファイルは、渡さずに、理由を `skipped` に足す。
async function readMethods(reading: Reading): Promise<MethodFile[]> {
  checkFolder(reading, METHODS_DIR);
  const methods: MethodFile[] = [];
  for (const name of reading.children(METHODS_DIR).keys()) {
    const path = `${METHODS_DIR}/${name}`;
    // フォルダの中の項目は、ファイルごとでなく、フォルダを1か所として報告する。フォルダは、ファイルとしては見つからない。
    if (reading.entry(path) === undefined) {
      reading.fail(path, "unknown_method");
      continue;
    }
    const content = await reading.text(path);
    if (content === undefined) continue;
    const file = { name, content: dropInstructionNotes(content) };
    const problem = methodProblem(file);
    if (problem !== undefined) reading.fail(path, problem);
    else if (isBlankMethod(file)) reading.skipped.push(blankMethodNote(path));
    else methods.push(file);
  }
  return methods;
}

// `hooks/` を確かめる。あれば、渡すものとして true を返す。
// フックの定義(`hooks/hooks.json`)は、形と、呼ぶスクリプトがあることを確かめる。ほかのファイルは、フックのコマンドが使う道具なので、中身を見ない。
// フォルダごと渡すので、どの深さのシンボリックリンクとサブモジュールも、誤りにする。
async function readHooks(reading: Reading): Promise<boolean> {
  checkFolder(reading, HOOKS_DIR);
  const children = reading.children(HOOKS_DIR);
  if (children.size === 0) return false;
  for (const entries of children.values()) {
    for (const entry of entries) {
      const problem = linkProblem(entry);
      if (problem !== undefined) reading.fail(entry.path, problem);
    }
  }
  // `git archive` は、`.gitattributes` に従い、スクリプトを落とすか、中身を変える。守りのフックが、黙って消えないよう、断る。
  for (const entries of children.values()) {
    for (const entry of entries) {
      if (foldName(posix.basename(entry.path)) === ".gitattributes") {
        reading.fail(entry.path, "unexpected_entry");
      }
    }
  }
  // 綴りだけが違う `Hooks.json` は、読まれないまま、黙って効かなくなる。
  for (const name of children.keys()) {
    if (foldName(name) === foldName(HOOKS_FILE.slice(HOOKS_DIR.length + 1))) {
      if (`${HOOKS_DIR}/${name}` !== HOOKS_FILE) {
        reading.fail(`${HOOKS_DIR}/${name}`, "misspelled_name");
      }
    }
  }
  const file = reading.entry(HOOKS_FILE);
  if (file === undefined) {
    reading.fail(HOOKS_FILE, "missing_hooks_file");
  } else if (linkProblem(file) === undefined) {
    const config = await reading.json(HOOKS_FILE, z.unknown(), (value) =>
      hooksConfigIssues(HOOKS_FILE, value),
    );
    // 呼ぶスクリプトがないフックは、シェルが 126 か 127 で終わるだけで、止めない。守りが、黙って効かなくなる。
    if (config !== undefined) {
      const isFile = (path: string) => reading.entry(path)?.kind === "file";
      for (const issue of hookScriptIssues(HOOKS_FILE, config, isFile)) {
        reading.fail(issue.file, issue.problem);
      }
    }
  }
  return true;
}

// エージェントが受け付ける形の権限の規則か。
function isRule(rule: unknown): rule is string {
  return typeof rule === "string" && isValidPermissionRule(rule);
}

/**
 * プロダクトの拡張リポジトリを、決めたコミットの時点から読む。
 *
 * リポジトリの直下の次のファイルだけを読む。どれも、なくてよい。
 * - `instructions.md`: 指示
 * - `skills/<名前>/SKILL.md`: skill。フォルダごと渡す
 * - `agents/<名前>.md`: サブエージェント
 * - `mcp.json`: `mcpServers`
 * - `settings.json`: `permissions.allow` と `permissions.deny`だけ
 * - `hooks/hooks.json`: フックの定義。形を確かめる(`hooksConfigIssues`)。`hooks/` は、中のファイルごと渡す
 * - `methods/<名前>.md`: 工程の手法のファイル。本体の同じ名前のものを置き換える
 * - `pr-template.md`: PR の本文に足す欄。ここでは読めることだけを確かめる(`findTemplate` が読む)
 * ほかのファイルは読まない。`CLAUDE.md` と `.claude/` は、拡張リポジトリ自身で作業するときの設定なので、渡さない。
 *
 * リポジトリの拡張と違い、読めない部品や、形の合わない部品を捨てて進めない。壊れているものとして、誤りの場所を返す。
 * シンボリックリンク、サブモジュール、コミットにあるのに読めないファイル、JSON でないか形の合わないファイル、
 * 形の合わない権限の規則、`SKILL.md` のない skill のフォルダ、`skills/` と `agents/` の中の部品でない項目、`methods/` の中の、差し替えられない名前と長すぎるファイルが、誤りになる。
 * 安全のために外すのは、危ない名前の MCP サーバーと、このファクトリー自身を指す MCP サーバーだけで、理由を `skipped` に残す。
 *
 * @param git 複製を読む `GitWorkspace`。先に `sync` してあること。
 * @param fullName GitHub の `owner/name`。
 * @param sha 読む時点のコミット。
 * @param factoryPorts このファクトリーが待ち受けているポート。ここに並ぶポートのループバックを指すサーバーを、渡さない。
 * @returns 読めれば、プロダクトの拡張の段。誤りがあれば、見つかったすべての誤りの場所。
 */
export async function readProductStage(
  git: GitWorkspace,
  fullName: string,
  sha: string,
  factoryPorts: readonly number[],
): Promise<ProductStageRead> {
  // コミットの木を読めなければ、`listFiles` が投げる。読めなかった拡張を、何もない拡張として通さない。
  const list = await git.listFiles(fullName, sha, "");
  const reading = createReading(git, fullName, sha, list);
  const instructions = await reading.text(INSTRUCTIONS_PATH);
  const skills: NamedItem[] = [];
  const skillsWithHooks: string[] = [];
  checkFolder(reading, SKILLS_DIR);
  for (const [name, entries] of reading.children(SKILLS_DIR)) {
    const skill = await readSkill(reading, name, entries);
    if (skill === undefined) continue;
    skills.push({ name, source: skill.source });
    if (skill.hooks) skillsWithHooks.push(name);
  }
  checkFolder(reading, AGENTS_DIR);
  const agents = await readAgents(reading);
  const mcp = await reading.json(MCP_PATH, mcpConfigSchema, (value) =>
    lookalikeIssues(MCP_PATH, value, "mcpServers", MCP_SERVERS_FORMS),
  );
  const servers = mcp?.mcpServers ?? {};
  if (Object.values(servers).some((server) => !isObject(server))) {
    reading.fail(MCP_PATH, "invalid_shape");
  }
  const settings = await reading.json(
    SETTINGS_PATH,
    permissionsSettingsSchema,
    (value) => [
      ...lookalikeIssues(
        SETTINGS_PATH,
        value,
        "permissions",
        PERMISSIONS_FORMS,
      ),
      ...permissionKeyIssues(value),
    ],
  );
  const allow = settings?.permissions.allow ?? [];
  const deny = settings?.permissions.deny ?? [];
  // 形の合わない規則が1つでもあれば、捨てずに、設定のファイルを壊れているものとして扱う。
  if (![...allow, ...deny].every(isRule)) {
    reading.fail(SETTINGS_PATH, "invalid_rule");
  }
  const hooks = await readHooks(reading);
  const methods = await readMethods(reading);
  // PR の本文に足す欄は、本文を作るときに読む。ここでは、読めることだけを確かめる。
  await reading.text(PR_TEMPLATE_PATH);
  checkRootSpelling(reading);
  if (reading.issues.length > 0) return { ok: false, issues: reading.issues };
  return {
    ok: true,
    stage: {
      stage: "product",
      sha,
      instructions:
        instructions === undefined || instructions.trim() === ""
          ? []
          : [{ name: INSTRUCTIONS_PATH, content: instructions }],
      skills,
      agents,
      mcpServers: safeServers(servers, reading.skipped, factoryPorts, MCP_PATH),
      allow: allow.filter(isRule),
      deny: deny.filter(isRule),
      methods,
      reserved: [],
      skipped: reading.skipped,
      hooks,
      skillsWithHooks,
    },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
