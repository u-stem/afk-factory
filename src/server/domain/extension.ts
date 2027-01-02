import { AGENT_GITHUB_SERVER_NAME } from "@/server/domain/agent-github";
import type { MethodFile } from "@/server/domain/stage-methods";
import type { Result } from "@/server/domain/validation";

/** 本体と拡張の段の一覧。広い順に並べる。 */
export const EXTENSION_STAGES = ["factory", "product", "repository"] as const;

/** 拡張の段。 */
export type ExtensionStage = (typeof EXTENSION_STAGES)[number];

/** 拡張の記録の種類の一覧。 */
export const EXTENSION_RECORD_KINDS = [
  "instructions",
  "skill",
  "agent",
  "mcp",
  "hooks",
  "method",
  "skipped",
] as const;

/**
 * 指示の届け先の一覧。セッションにできることの、少ない順に並べる。
 *
 * - `read`: ファイルを読むか、道具を持たずに答えを書くセッション
 * - `github`: `read` に加えて、GitHub を読む道具を持つセッション
 * - `work`: `github` に加えて、コマンドを動かし、ファイルを書き換えられるセッション
 *
 * 後の届け先は、前の届け先にできることを、すべて持つ。指示は、書いた届け先と、それより後の届け先に渡す。
 */
export const INSTRUCTION_AUDIENCES = ["read", "github", "work"] as const;

/** 指示の届け先。 */
export type InstructionAudience = (typeof INSTRUCTION_AUDIENCES)[number];

/** `ext/` の、届け先ごとの指示のファイル。 */
export const INSTRUCTION_FILES = {
  read: "instructions.read.md",
  github: "instructions.github.md",
  work: "instructions.md",
} as const satisfies Record<InstructionAudience, string>;

/** `ext/` の、エージェントに渡す設定のファイル。 */
export const SETTINGS_FILE = "settings.json";

/**
 * `ext/` の、エージェントの Bash の道具が、コマンドの前に読み込むシェルのファイル。
 *
 * 本体が同梱したファイルの写しで、標準入力を閉じ、別名を消す。
 * 起動のたびに、起動の環境変数 `CLAUDE_ENV_FILE` が、このファイルを指す。
 */
export const SHELL_ENV_FILE = "shell-env.sh";

/**
 * `ext/` の、フックをすべて切る設定のファイル。
 *
 * `SETTINGS_FILE` と同じ中身に、`disableAllHooks: true` を足したもの。道具を1つも渡さない起動に使う。
 * そこでは、フックが止められるものがなく、構造化した出力の内部の道具を止めたり、起動と終わりのフックが動いたりするだけなので、切る。
 */
export const SETTINGS_NO_HOOKS_FILE = "settings.no-hooks.json";

/**
 * `ext/` の、道具の呼び出しをすべて断る設定のファイル。
 *
 * `SETTINGS_FILE` と同じ中身に、`PreToolUse` のフックを1つ足したもの。フックは、どの道具の呼び出しも断る。
 * 続ける起動(作業か、読むだけ)と同じ道具、MCP、plugin のまま、答えを文で書かせる起動(`AgentRequest.denyToolCalls`)に使う。
 * 設定のファイルは、会話の前置き(道具の一覧)に入らない。選ぶ設定を変えても、続けるセッションのキャッシュを書き直さない。
 */
export const SETTINGS_DENY_TOOLS_FILE = "settings.deny-tools.json";

/**
 * `ext/` の、読むだけの起動に渡す MCP の設定のファイル。
 *
 * ファクトリーが渡す、GitHub を読むサーバー(`AGENT_GITHUB_SERVER_NAME`)だけを持つ。
 * プロダクトの拡張とリポジトリの拡張の MCP サーバーは、読むだけの起動には渡さない。
 */
export const MCP_READ_ONLY_FILE = "mcp.read-only.json";

/**
 * 読むだけの起動に渡す組み込みの道具。ファイルを読む、探すだけで、書く、動かす、外に出る道具は含めない。
 *
 * 実行ごとに現れる MCP の道具は、ここには数えない(`initMismatches`)。
 */
export const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"] as const;

/** プロダクトの拡張リポジトリで、フックを置くフォルダ。plugin の `hooks/` に、そのまま写す。 */
export const HOOKS_DIR = "hooks";

/** フックの定義のファイル。plugin の `hooks/hooks.json` として、エージェントが読む。記録には、このパスを残す。 */
export const HOOKS_FILE = `${HOOKS_DIR}/hooks.json`;

/** ファクトリーの plugin の名前。skill とサブエージェントは `<この名前>:<部品の名前>` で現れる。 */
export const AGENT_PLUGIN_NAME = "afk";

/**
 * 初期設定のタスクにだけ渡す、ファクトリーの本体に同梱した skill の名前。
 *
 * 初期設定の進め方の SSOT である。本体が予約した名前なので、より後の段は、同じ名前を使えない。
 */
export const SETUP_SKILL_NAME = "initial-setup";

/** エージェントが `Skill` ツールで呼び出す、初期設定の skill の名前。 */
export const SETUP_SKILL_INVOCATION = `${AGENT_PLUGIN_NAME}:${SETUP_SKILL_NAME}`;

/** 名前を持つ拡張の部品。 */
export type NamedItem = {
  readonly name: string;
  /** 本体と拡張を書く側がファイルを取り出すための場所の目印。本体は同梱したフォルダの絶対パス、プロダクトとリポジトリの拡張は、それぞれのリポジトリの SHA の時点のパス。 */
  readonly source: string;
};

/** 段の指示のファイル1つ。 */
export type InstructionFile = {
  /** 記録に残す名前。プロダクトとリポジトリの拡張は、それぞれのリポジトリ直下からのパス、本体は同梱したファイルの名前。 */
  readonly name: string;
  readonly content: string;
  /** 渡す届け先のうち、できることが最も少ないもの。省くと `read` で、すべての届け先に渡す。本体だけが使う。 */
  readonly audience?: InstructionAudience;
};

/** 1つの段が持つ拡張。 */
export type StageExtensions = {
  readonly stage: ExtensionStage;
  /** 本体は null。 */
  readonly sha: string | null;
  /** 読んだ指示のファイル。読んだ順で、段の指示になるときは空行でつなぐ。なければ空。 */
  readonly instructions: readonly InstructionFile[];
  /** 名前はフォルダ名。 */
  readonly skills: readonly NamedItem[];
  /** 名前はファイル名から `.md` を除いたもの。 */
  readonly agents: readonly NamedItem[];
  /** MCP の設定(リポジトリの拡張は `.mcp.json`、プロダクトの拡張は `mcp.json`)の `mcpServers`。中身は検証済みの JSON で、ここでは名前だけを見る。 */
  readonly mcpServers: Readonly<Record<string, unknown>>;
  readonly allow: readonly string[];
  readonly deny: readonly string[];
  /** 工程の手法のファイル。読めて、渡してよいものだけを入れる(`methodProblem`)。省くと、ない。 */
  readonly methods?: readonly MethodFile[];
  /** 本体だけが持つ。本体の skill の名前を、より後の段(プロダクトの拡張とリポジトリの拡張)が使うとエラーにする。置き換えを許さず、実行を止める。 */
  readonly reserved: readonly string[];
  /** 捨てた部品や規則と、読まなかったもの(frontmatter のキー、指示の取り込み)の、短い英語の理由。パスを含む。実行は止めず、記録にだけ残す。プロダクトの拡張は、読めない部品を捨てずに壊れたものとして扱うので、ここに入るのは安全のために外した部品だけ。 */
  readonly skipped: readonly string[];
};

/**
 * プロダクトの拡張の段。フックを持てるのは、この型の段だけである。
 *
 * フックは、エージェントの道具の呼び出しの外で、ホストのコマンドを動かす。
 * 信頼する段にだけ持たせるため、`hooks` と `skillsWithHooks` は、この型にだけ置く。
 * 重ねる側(`mergeExtensions`)も、`stage` が `product` の段の `hooks` だけを数える。
 */
export type ProductStageExtensions = StageExtensions & {
  /** 拡張リポジトリの `hooks/` を、plugin に写して渡すか。省くと、渡さない。 */
  readonly hooks?: boolean;
  /** エージェントが呼べて、frontmatter にフックを持つ skill の名前。省くと、ない。 */
  readonly skillsWithHooks?: readonly string[];
};

/** 重ねた後の部品。名前が同じなら、より後の段のものだけが残っている。 */
type MergedItem = NamedItem & { readonly stage: ExtensionStage };

/** 重ねた後の手法のファイル。どの段のものかを添える。 */
type MergedMethod = MethodFile & {
  readonly stage: ExtensionStage;
  readonly sha: string | null;
};

/** どの段のどの部品を渡したかの記録。 */
type ExtensionRecord = {
  readonly kind: (typeof EXTENSION_RECORD_KINDS)[number];
  /** `skipped` のときは、捨てたか読まなかった理由。 */
  readonly name: string;
  readonly stage: ExtensionStage;
  readonly sha: string | null;
};

/** 段を重ねた結果。 */
export type MergedExtensions = {
  /** 届け先ごとの指示。届け先に渡すファイルを、段ごとに見出しを付けて連結し、末尾に優先の順を伝える文を足したもの。渡す指示がなければ空文字。 */
  readonly instructions: Readonly<Record<InstructionAudience, string>>;
  readonly skills: readonly MergedItem[];
  readonly agents: readonly MergedItem[];
  readonly mcpServers: Readonly<Record<string, unknown>>;
  /** プロダクトの拡張の `hooks/` を、plugin に写して渡すか。名前での置き換えはなく、ほかの段は足せず、消せない。 */
  readonly hooks: boolean;
  /** 和。重複なし。 */
  readonly allow: readonly string[];
  /** 和。重複なし。 */
  readonly deny: readonly string[];
  /** 名前ごとに、いちばん狭い段のもの1つ。つなげずに、まるごと置き換える。 */
  readonly methods: readonly MethodFile[];
  /** 指示のファイルは、渡す届け先によらず、すべてを書く。手法のファイルは、本体のものを差し替えたときだけを書く。 */
  readonly record: readonly ExtensionRecord[];
};

/** 段の重ね方で起きるエラー。 */
export type ExtensionError =
  | {
      readonly kind: "reserved_name";
      /** 本体が予約した名前。 */
      readonly name: string;
      /** その名前を使った段。 */
      readonly stage: ExtensionStage;
    }
  | {
      readonly kind: "colliding_names";
      readonly name: string;
      /** `name` と綴りだけが違い、同じフォルダやファイルになる名前。 */
      readonly other: string;
      /** 綴りだけが違う部品の種類。 */
      readonly part: "skill" | "agent";
      /** `name` の部品を残した段。 */
      readonly stage: ExtensionStage;
      /** `other` の部品を残した段。 */
      readonly otherStage: ExtensionStage;
    };

const STAGE_HEADINGS: Readonly<Record<ExtensionStage, string>> = {
  factory: "ファクトリーの本体",
  product: "プロダクトの拡張",
  repository: "リポジトリの拡張",
};

// 理由: 書かないと、リポジトリの指示にある、人が手元で行う手順(push や PR の作成など)が、本体の決まりより優先されうるため。
// 消してよい条件: この文を外した実行で、食い違う指示があっても、本体の決まりと、狭い段の拡張に従うことを確かめたとき。
const PRIORITY_NOTE = [
  `見出しどうしで指示が食い違うときは、「${STAGE_HEADINGS.factory}」の指示を、ほかの見出しの指示より優先してください。`,
  `「${STAGE_HEADINGS.product}」と「${STAGE_HEADINGS.repository}」の指示が食い違うときは、「${STAGE_HEADINGS.repository}」の指示を優先してください。`,
].join("");

// 届け先に渡す指示のファイルか。
function reaches(file: InstructionFile, audience: InstructionAudience) {
  return (
    INSTRUCTION_AUDIENCES.indexOf(file.audience ?? "read") <=
    INSTRUCTION_AUDIENCES.indexOf(audience)
  );
}

// 1つの届け先に渡す指示を、段ごとに見出しを付けて、広い順につなぐ。渡すファイルのない段は、見出しも書かない。
function instructionsFor(
  stages: readonly StageExtensions[],
  audience: InstructionAudience,
): string {
  const sections = stages.flatMap((stage) => {
    const files = stage.instructions.filter((file) => reaches(file, audience));
    if (files.length === 0) return [];
    const body = files.map((file) => file.content).join("\n\n");
    return [`## ${STAGE_HEADINGS[stage.stage]}\n\n${body}`];
  });
  return sections.length === 0 ? "" : [...sections, PRIORITY_NOTE].join("\n\n");
}

/**
 * 段の拡張を重ねる。
 *
 * 名前が同じ skill、サブエージェント、MCP サーバーは、より後の（狭い）段のものが残る。
 * 指示は、届け先(`InstructionAudience`)ごとに、段ごとに見出しを付けて広い順に連結する。1つの段に複数のファイルがあれば、空行でつなぐ。
 * 指示の優先は、部品の置き換えと違い、本体がいつも先で、その次がリポジトリの拡張、最後がプロダクトの拡張である。
 * allow と deny は、すべての段の和を取る。
 * 手法のファイルは、名前ごとに、より後の段のものがまるごと置き換える。本体のものは、いつも同じなので、記録には書かない。
 *
 * @param stages 広い順に並べた段。先頭が最も広い段。
 * @returns 重ねた結果。より後の段が、前の段の `reserved` にある名前を使っていたら(大文字小文字と全角半角の違いも同じ名前とみなす)、予約した名前を、使った段ごとにすべて返す。綴りだけが違う skill どうしか、サブエージェントどうしがあれば、その組と、それぞれを残した段を返す。
 */
export function mergeExtensions(
  stages: readonly StageExtensions[],
): Result<MergedExtensions, ExtensionError> {
  const errors = reservedNameErrors(stages);
  if (errors.length > 0) return { ok: false, errors };

  const skills = mergeItems(stages, (stage) => stage.skills);
  const agents = mergeItems(stages, (stage) => stage.agents);
  const collisions = [
    ...collisionErrors("skill", skills),
    ...collisionErrors("agent", agents),
  ];
  if (collisions.length > 0) return { ok: false, errors: collisions };
  const mcpServers = new Map<
    string,
    { readonly value: unknown; readonly stage: StageExtensions }
  >();
  const allow = new Set<string>();
  const deny = new Set<string>();
  const record: ExtensionRecord[] = [];
  // フックは名前を持たず、置き換えの対象にならない。プロダクトの拡張の段だけが持てる。
  const hooksStage = stages.find(carriesHooks);

  for (const stage of stages) {
    // 指示は部品の名前を持たないので、記録には元のファイルの名前を、読んだファイルごとに書く。
    for (const file of stage.instructions) {
      record.push({
        kind: "instructions",
        name: file.name,
        stage: stage.stage,
        sha: stage.sha,
      });
    }
    for (const [name, value] of Object.entries(stage.mcpServers)) {
      mcpServers.set(name, { value, stage });
    }
    for (const rule of stage.allow) allow.add(rule);
    for (const rule of stage.deny) deny.add(rule);
  }

  record.push(...itemRecords("skill", skills), ...itemRecords("agent", agents));
  for (const [name, item] of mcpServers) {
    record.push({
      kind: "mcp",
      name,
      stage: item.stage.stage,
      sha: item.stage.sha,
    });
  }

  if (hooksStage !== undefined) {
    record.push({
      kind: "hooks",
      name: HOOKS_FILE,
      stage: hooksStage.stage,
      sha: hooksStage.sha,
    });
  }

  const methods = mergeMethods(stages);
  record.push(...methodRecords(methods));

  for (const stage of stages) {
    for (const reason of stage.skipped) {
      record.push({
        kind: "skipped",
        name: reason,
        stage: stage.stage,
        sha: stage.sha,
      });
    }
  }

  return {
    ok: true,
    value: {
      instructions: {
        read: instructionsFor(stages, "read"),
        github: instructionsFor(stages, "github"),
        work: instructionsFor(stages, "work"),
      },
      skills: survivingItems(skills),
      agents: survivingItems(agents),
      mcpServers: Object.fromEntries(
        [...mcpServers].map(([name, item]) => [name, item.value]),
      ),
      hooks: hooksStage !== undefined,
      allow: [...allow],
      deny: [...deny],
      methods: methods.map(({ name, content }) => ({ name, content })),
      record,
    },
  };
}

// 手法のファイルを、名前ごとに、後の段のもので置き換えながら集める。
function mergeMethods(stages: readonly StageExtensions[]): MergedMethod[] {
  const methods = new Map<string, MergedMethod>();
  for (const { stage, sha, methods: files = [] } of stages) {
    for (const file of files) methods.set(file.name, { ...file, stage, sha });
  }
  return [...methods.values()];
}

// 差し替えた手法のファイルの記録。本体のものまで並べると、PR の本文の記録が読みにくくなるので、書かない。
function methodRecords(methods: readonly MergedMethod[]): ExtensionRecord[] {
  return methods
    .filter(({ stage }) => stage !== "factory")
    .map(({ name, stage, sha }) => ({ kind: "method", name, stage, sha }));
}

// フックを渡す段か。`stage` が `product` で、`hooks` が真のものだけ。ほかの段が `hooks` を持っていても、数えない。
function carriesHooks(stage: StageExtensions): boolean {
  return stage.stage === "product" && "hooks" in stage && stage.hooks === true;
}

/** 重ねた部品に、記録に使う段の SHA を添えたもの。 */
type SurvivingItem = MergedItem & { readonly sha: string | null };

// skill とサブエージェントを、名前が同じなら後の段のもので置き換えながら集める。
function mergeItems(
  stages: readonly StageExtensions[],
  pick: (stage: StageExtensions) => readonly NamedItem[],
): Map<string, SurvivingItem> {
  const items = new Map<string, SurvivingItem>();
  for (const stage of stages) {
    for (const item of pick(stage)) {
      items.set(item.name, { ...item, stage: stage.stage, sha: stage.sha });
    }
  }
  return items;
}

function itemRecords(
  kind: "skill" | "agent",
  items: ReadonlyMap<string, SurvivingItem>,
): ExtensionRecord[] {
  return [...items].map(([name, item]) => ({
    kind,
    name,
    stage: item.stage,
    sha: item.sha,
  }));
}

function survivingItems(
  items: ReadonlyMap<string, SurvivingItem>,
): MergedItem[] {
  return [...items.values()].map(({ name, source, stage }) => ({
    name,
    source,
    stage,
  }));
}

/**
 * 部品の名前を、同じものか比べるための形にする。
 *
 * 大文字と小文字を区別しないファイルシステム(macOS の既定)では、`Foo` と `foo` が同じフォルダになる。
 * Unicode の別の書き方(全角、分解した形)も、同じ名前として扱う。
 *
 * @param name 部品の名前。
 * @returns NFKC に整えて、小文字にした名前。
 */
export function foldName(name: string): string {
  return name.normalize("NFKC").toLowerCase();
}

/**
 * 名前の中から、`foldName` が同じになる、綴りの違う名前の組を見つける。
 *
 * @param names 同じ種類の部品の名前。同じ綴りの重なりは数えない。
 * @returns 先に現れた名前と、後に現れた名前の組。
 */
export function collidingNames(
  names: Iterable<string>,
): readonly (readonly [string, string])[] {
  const seen = new Map<string, string>();
  const pairs: (readonly [string, string])[] = [];
  for (const name of names) {
    const first = seen.get(foldName(name));
    if (first === undefined) seen.set(foldName(name), name);
    else if (first !== name) pairs.push([first, name]);
  }
  return pairs;
}

// 前の段が予約した名前を、後の段が使っていないかを調べる。名前は、`foldName` で比べる。
// 予約した名前を、大文字や全角に変えて、すり抜けられないようにするため。
function reservedNameErrors(
  stages: readonly StageExtensions[],
): ExtensionError[] {
  // 同じ名前を、skill とサブエージェントなど、複数の部品が使っても、エラーは段と名前ごとに1つにする。報告するのは、予約した名前である。
  const errors: ExtensionError[] = [];
  const reserved = new Map<string, string>();
  for (const stage of stages) {
    const used = [
      ...stage.skills.map((item) => item.name),
      ...stage.agents.map((item) => item.name),
      ...Object.keys(stage.mcpServers),
    ];
    const names = new Set<string>();
    for (const name of used) {
      const original = reserved.get(foldName(name));
      if (original !== undefined) names.add(original);
    }
    for (const name of names) {
      errors.push({ kind: "reserved_name", name, stage: stage.stage });
    }
    for (const name of stage.reserved) reserved.set(foldName(name), name);
  }
  return errors;
}

// 綴りだけが違い、同じフォルダやファイルになる、skill どうし、サブエージェントどうしを見つける。
// 名前は Map の鍵なので、綴りが同じ名前は重ならない。
function collisionErrors(
  part: "skill" | "agent",
  items: ReadonlyMap<string, SurvivingItem>,
): ExtensionError[] {
  const seen = new Map<
    string,
    { readonly name: string; readonly stage: ExtensionStage }
  >();
  const errors: ExtensionError[] = [];
  for (const [name, item] of items) {
    const first = seen.get(foldName(name));
    if (first === undefined) {
      seen.set(foldName(name), { name, stage: item.stage });
    } else {
      errors.push({
        kind: "colliding_names",
        name: first.name,
        other: name,
        part,
        stage: first.stage,
        otherStage: item.stage,
      });
    }
  }
  return errors;
}

// ツールの名前。MCP の道具は、サーバー名にハイフンなどを含められる。
const PERMISSION_TOOL = /^(?:[A-Za-z][A-Za-z0-9_]*|mcp__[A-Za-z0-9_.*-]+)$/;

// 制御文字(改行を含む)。
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * 権限の規則が、`Tool` か `Tool(<内容>)` の形かを調べる。
 *
 * エージェントは、形の合わない規則を含む設定ファイルを、黙ってまるごと無視する。
 * そうなるとファクトリーの deny も消えるので、渡す前に1つずつ確かめる。
 * 内容の中の括弧は、対になっていればよい。`\(` と `\)` は数えない。
 *
 * @param rule 規則の文字列。
 */
export function isValidPermissionRule(rule: string): boolean {
  if (CONTROL_CHARACTER.test(rule)) return false;
  const open = rule.indexOf("(");
  if (open === -1) return PERMISSION_TOOL.test(rule);
  return (
    PERMISSION_TOOL.test(rule.slice(0, open)) &&
    isOneGroup(rule.slice(open)) &&
    rule.length > open + 2
  );
}

// `(` で始まる文字列全体が、1組の対になった括弧で閉じているか。途中で閉じて、また開くものは認めない。
function isOneGroup(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") {
      index++;
    } else if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
      if (depth === 0 && index !== text.length - 1) return false;
    }
  }
  return depth === 0;
}

/**
 * 読むだけの起動で、`system/init` に現れるはずの値を決める。
 *
 * 道具は、読む道具(`READ_ONLY_TOOLS`)だけにする。MCP サーバーは、GitHub を読むサーバーだけにする。
 * skill、サブエージェント、plugin は、書いた拡張のまま。道具を絞るので、呼び出せない。
 *
 * @param expected 実行の拡張から作った、現れるはずの値。
 * @param projectNames PR の木が持つ、プロジェクトの skill とサブエージェントの名前。現れたら食い違いにする。
 */
export function readOnlyExpected(
  expected: ExpectedInit,
  projectNames: readonly string[] = [],
): ExpectedInit {
  return {
    ...expected,
    projectNames,
    tools: READ_ONLY_TOOLS,
    mcpServers: expected.mcpServers.filter(
      (name) => name === AGENT_GITHUB_SERVER_NAME,
    ),
  };
}

// プロジェクトの skill、サブエージェント、スラッシュコマンドの置き場。名前は、skill ではフォルダ、ほかはファイルの名前である。
const PROJECT_EXTENSION_PATH =
  /^\.claude\/(?:skills\/([^/]+)\/|(?:agents|commands)\/([^/]+)\.md$)/;

/**
 * 木のパスから、プロジェクトの skill とサブエージェントとスラッシュコマンドの名前を集める。
 *
 * レビューする PR は、`.claude/` に、skill やサブエージェントを足せる。
 * 読むだけの起動で、それらが現れたことを、`initMismatches` が食い違いとみなして止める。
 * これは見張りであり、保証ではない。見つけたものに止まるだけで、見つけられない名前や書き方は、通る。
 * 境界は、起動の引数 `--setting-sources ""` と、道具の厳密な突き合わせである。
 *
 * @param paths 木の、追跡しているファイルのパス。
 * @returns 重ならない名前。
 */
export function projectExtensionNames(
  paths: readonly string[],
): readonly string[] {
  const names = new Set<string>();
  for (const path of paths) {
    const match = PROJECT_EXTENSION_PATH.exec(path);
    const name = match?.[1] ?? match?.[2];
    if (name !== undefined) names.add(name);
  }
  return [...names];
}

/**
 * 段の拡張を、指示の文と手法のファイルだけにする。
 *
 * skill、サブエージェント、MCP サーバー、フック、許可の規則、禁止の規則を捨て、指示のファイル、手法のファイル、捨てた理由の記録だけを残す。
 * 渡された段の値を写さず、項目を1つずつ選ぶ。プロダクトの拡張の段が持つフックの印(`ProductStageExtensions`)を、持ち越さないため。
 * 読むだけのレビューが、プロダクトの拡張とリポジトリの拡張から、道具や動かすものを受け取らないために使う。
 * 本体は、この関数に通さない。本体の MCP サーバーと禁止の規則を残すため。
 *
 * @param stage 段の拡張。
 */
export function instructionsOnly(stage: StageExtensions): StageExtensions {
  return {
    stage: stage.stage,
    sha: stage.sha,
    instructions: stage.instructions,
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    methods: stage.methods ?? [],
    reserved: stage.reserved,
    skipped: stage.skipped,
  };
}

/**
 * 見出しを作るコマンド(`headersHelper`)を持つ MCP サーバーを探す。
 *
 * claude は、このコマンドを、コマンドの囲いを通さずに動かす(claude 2.1.358 で確かめた)。
 * 囲いを使う実行は、これがあれば、エージェントを起こさない。
 *
 * @param servers 重ねた後の、名前ごとの MCP サーバー。
 * @returns 最初に見つけたサーバーの名前。なければ undefined。
 */
export function serverWithHeadersHelper(
  servers: MergedExtensions["mcpServers"],
): string | undefined {
  return Object.entries(servers).find(
    ([, server]) =>
      typeof server === "object" &&
      server !== null &&
      "headersHelper" in server,
  )?.[0];
}

/** `system/init` イベントのうち、突き合わせに使う項目。 */
export type InitEvent = {
  readonly tools: readonly string[];
  readonly mcpServers: readonly string[];
  readonly plugins: readonly string[];
  readonly skills: readonly string[];
  readonly agents: readonly string[];
  readonly permissionMode: string;
};

/** ファクトリーが渡したつもりの内容。 */
export type ExpectedInit = {
  readonly tools: readonly string[];
  /**
   * 起動の引数(`--disallowedTools`)でも禁じる規則。本体の deny の規則である。
   *
   * 設定のファイルの deny と同じ規則を、引数でも渡す。`system/init` には現れないので、突き合わせには使わない。
   */
  readonly disallowedTools: readonly string[];
  readonly mcpServers: readonly string[];
  /** ファクトリーの plugin の名前。skill とサブエージェントは `<pluginName>:<name>` で現れる。 */
  readonly pluginName: string;
  /** plugin の skill の名前（`<pluginName>:` を付けない形）。 */
  readonly skills: readonly string[];
  /** plugin のサブエージェントの名前（`<pluginName>:` を付けない形）。 */
  readonly agents: readonly string[];
  readonly permissionMode: string;
  /**
   * レビューする PR の木が持つ、プロジェクトの skill とサブエージェントの名前(`projectExtensionNames`)。
   * 読むだけの起動だけが持つ。`system/init` に、接頭辞のない同じ名前が現れたら、食い違いとみなして止める。見張りであり、保証ではない。
   * 組み込みの skill とサブエージェントは、接頭辞がなくても数えない。この名前と同じものだけを、PR が足したものとして止める。
   */
  readonly projectNames?: readonly string[];
};

// Claude Code が自分で足す plugin の名前の頭。
const BUILT_IN_PLUGIN_PREFIX = "cc-plugin-";

// MCP サーバーの道具の名前の頭。道具の一覧には、サーバーごとの道具も現れる。
// サーバーは別に突き合わせるので、道具としては数えない。数えると、MCP のあるリポジトリで毎回食い違う。
const MCP_TOOL_PREFIX = "mcp__";

/**
 * 起動時の `system/init` イベントを、渡したつもりの内容と突き合わせる。
 *
 * 組み込みの skill とサブエージェント、`cc-plugin-` で始まる plugin、`mcp__` で始まる道具は数えない。
 *
 * @param init エージェントが報告した起動時の状態。
 * @param expected ファクトリーが渡したつもりの内容。
 * @returns 食い違いの短い英語の説明。空なら一致している。
 */
export function initMismatches(
  init: InitEvent,
  expected: ExpectedInit,
): readonly string[] {
  const { pluginName } = expected;
  const pluginItems = (
    actual: readonly string[],
    names: readonly string[],
  ) => ({
    actual: actual.filter((name) => name.startsWith(`${pluginName}:`)),
    expected: names.map((name) => `${pluginName}:${name}`),
  });
  const skills = pluginItems(init.skills, expected.skills);
  const agents = pluginItems(init.agents, expected.agents);
  const mismatches: string[] = [
    ...setDifferences(
      "tool",
      init.tools.filter((name) => !name.startsWith(MCP_TOOL_PREFIX)),
      expected.tools,
    ),
    ...setDifferences("mcp server", init.mcpServers, expected.mcpServers),
    ...setDifferences(
      "plugin",
      init.plugins.filter(
        (name) =>
          name === pluginName || !name.startsWith(BUILT_IN_PLUGIN_PREFIX),
      ),
      [pluginName],
    ),
    // 現れた skill と agent は、渡した plugin の接頭辞（`afk:`）のものだけを数える。
    // 組み込みは設計上、比べない。worktree のプロジェクトの skill と agent も、接頭辞がないので見つけられない。
    // エージェントは worktree を書き換えられるので、既知の抜けである。
    ...setDifferences("skill", skills.actual, skills.expected),
    ...setDifferences("agent", agents.actual, agents.expected),
    // 読むだけの起動では、PR の木が足したプロジェクトの skill とサブエージェントが、現れていないことも確かめる。
    // 組み込みと見分けられないので、PR の木にある名前と、同じものだけを数える。
    ...projectDifferences("skill", init.skills, expected.projectNames),
    ...projectDifferences("agent", init.agents, expected.projectNames),
  ];
  if (init.permissionMode !== expected.permissionMode) {
    mismatches.push(
      `unexpected permission mode: ${init.permissionMode} (expected ${expected.permissionMode})`,
    );
  }
  return mismatches;
}

// 接頭辞のない名前のうち、PR の木が足した名前と同じものを、余分なものとして報告する。
function projectDifferences(
  label: string,
  actual: readonly string[],
  projectNames: readonly string[] | undefined,
): string[] {
  const names = new Set(projectNames);
  return actual
    .filter((name) => !name.includes(":") && names.has(name))
    .map((name) => `unexpected project ${label}: ${name}`);
}

// 集合として比べ、余分なものと足りないものを別々に報告する。
function setDifferences(
  label: string,
  actual: readonly string[],
  expected: readonly string[],
): string[] {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  return [
    ...[...actualSet]
      .filter((name) => !expectedSet.has(name))
      .map((name) => `unexpected ${label}: ${name}`),
    ...[...expectedSet]
      .filter((name) => !actualSet.has(name))
      .map((name) => `missing ${label}: ${name}`),
  ];
}
