import {
  type Candidates,
  type Choice,
  type CommandSpec,
  COMMON_OPTION_NOTES,
  type DynamicKind,
  HELP_COMMAND,
  type HelpSource,
} from "@/cli/command";

/** 補完のスクリプトを出せるシェル。 */
export const SHELLS = ["zsh", "bash"] as const;

/** 補完のスクリプトを出せるシェルの名前。 */
export type Shell = (typeof SHELLS)[number];

/**
 * 補完の入口の名前。`afkctl __complete <種類>` が、サーバーから引いた候補を出す。
 * 利用者が打つコマンドではないので、ヘルプにも補完にも出さない。
 */
export const COMPLETE_COMMAND = "__complete";

/** オプション1つ。コマンドの定義から作る。 */
type Flag = {
  readonly long: string;
  readonly short: string | undefined;
  /** 値の見出し。値を取らないオプションは undefined。 */
  readonly placeholder: string | undefined;
  readonly description: string;
  readonly candidates: Candidates | undefined;
};

// どのコマンドにも付けられるオプション。ヘルプの文は、`help.ts` と同じ言葉にする。
const HELP_FLAG: Flag = {
  long: "help",
  short: "h",
  placeholder: undefined,
  description: COMMON_OPTION_NOTES.help,
  candidates: undefined,
};

const NO_COLOR_FLAG: Flag = {
  long: "no-color",
  short: undefined,
  placeholder: undefined,
  description: COMMON_OPTION_NOTES.noColor,
  candidates: undefined,
};

// コマンドの名前の前に付けられるオプション。
const TOP_FLAGS: readonly Flag[] = [
  HELP_FLAG,
  {
    long: "version",
    short: "V",
    placeholder: undefined,
    description: "バージョンを表示する",
    candidates: undefined,
  },
  NO_COLOR_FLAG,
];

function flagsOf(spec: HelpSource): Flag[] {
  return [
    ...Object.entries(spec.options).map(([long, option]): Flag => ({
      long,
      short: option.short,
      placeholder: option.type === "string" ? option.value : undefined,
      description: option.description,
      candidates: option.candidates,
    })),
    HELP_FLAG,
    NO_COLOR_FLAG,
  ];
}

function namesOf(flag: Flag): string[] {
  return [
    ...(flag.short === undefined ? [] : [`-${flag.short}`]),
    `--${flag.long}`,
  ];
}

// `afkctl help <コマンド>` の定義。補完は、`help` の次に、コマンドの名前を出す。
function helpSpec(commands: readonly CommandSpec[]): HelpSource {
  return {
    ...HELP_COMMAND,
    positionals: [
      {
        name: "コマンド",
        optional: true,
        candidates: [...commands, HELP_COMMAND].map((command) => ({
          value: command.name,
          note: command.summary,
        })),
      },
    ],
  };
}

// `afkctl` の次に書けるコマンドの名前。`help` を含める。
function commandNames(commands: readonly CommandSpec[]): string[] {
  return [...commands.map((command) => command.name), HELP_COMMAND.name];
}

// 固定の候補の値を、語の並びにする。
function choiceValues(choices: readonly Choice[]): string[] {
  return choices.map((choice) => choice.value);
}

// サーバーから引く候補の種類ごとの、zsh の関数の名前と、候補の一覧の見出し。
const DYNAMIC: Readonly<
  Record<DynamicKind, { readonly name: string; readonly message: string }>
> = {
  item: { name: "items", message: "タスク" },
  "canceled-item": { name: "canceled_items", message: "中止したタスク" },
  "retryable-item": {
    name: "retryable_items",
    message: "やり直せるタスク",
  },
  "in-review-item": {
    name: "in_review_items",
    message: "PR の確認待ちのタスク",
  },
  "awaiting-input-item": {
    name: "awaiting_input_items",
    message: "入力待ちのタスク",
  },
  "done-item": { name: "done_items", message: "完了したタスク" },
  product: { name: "products", message: "プロダクト" },
};

const DYNAMIC_KINDS: readonly DynamicKind[] = [
  "item",
  "canceled-item",
  "retryable-item",
  "in-review-item",
  "awaiting-input-item",
  "done-item",
  "product",
];

// サーバーから引く候補か。
function isDynamic(
  candidates: Candidates | undefined,
): candidates is DynamicKind {
  return typeof candidates === "string" && candidates !== "file";
}

// POSIX シェルの単引用符。zsh と bash の文字列に使う。
function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

const HEADER =
  "afkctl のシェル補完。`afkctl completion <シェル>` が出す。生成物なので、直接は書き換えない。";

// ---- zsh ----

// `[説明]` の中の文。`]` と `[` と `\` を逃がす。
function zshDescription(text: string): string {
  return text.replaceAll(/[\\[\]]/g, (char) => `\\${char}`);
}

// `_arguments` の、`:` で区切る欄の文。`:` と `\` を逃がす。
function zshField(text: string): string {
  return text.replaceAll(/[\\:]/g, (char) => `\\${char}`);
}

// 値を引く動作。固定の候補は `((値\:"説明" …))`、サーバーから引くものは関数、自由な文は、補完しない印の空白。
function zshAction(candidates: Candidates | undefined): string {
  if (isDynamic(candidates)) return `_afkctl_${DYNAMIC[candidates].name}`;
  if (candidates === "file") return "_files";
  if (candidates === undefined) return " ";
  const entries = candidates.map(
    (choice) =>
      `${zshField(choice.value)}\\:"${choice.note.replaceAll(/["\\$`]/g, (char) => `\\${char}`)}"`,
  );
  return `((${entries.join(" ")}))`;
}

// `exclusive` は、同時に付けられないオプションと語。省くと、同じオプションの別名である。
function zshOption(flag: Flag, exclusive = namesOf(flag).join(" ")): string {
  const takesValue = flag.placeholder !== undefined;
  const long = `--${flag.long}${takesValue ? "=" : ""}`;
  const names =
    flag.short === undefined
      ? long
      : `{-${flag.short}${takesValue ? "+" : ""},${long}}`;
  const value =
    flag.placeholder === undefined
      ? ""
      : `:${zshField(flag.placeholder)}:${zshAction(flag.candidates)}`;
  return `'(${exclusive})'${names}${shellQuote(`[${zshDescription(flag.description)}]${value}`)}`;
}

// 位置で渡す値の定義。`many` と `joined` は、残りのすべての語に当たる。
function zshPositionals(spec: HelpSource): string[] {
  return spec.positionals.map((slot, index) => {
    const rest = slot.many === true || slot.joined === true;
    const position = rest ? "*" : String(index + 1);
    const optional = slot.optional === true ? ":" : "";
    return shellQuote(
      `${position}:${optional}${zshField(slot.name)}:${zshAction(slot.candidates)}`,
    );
  });
}

function zshCommandFunction(spec: HelpSource): string[] {
  const specs = [
    ...flagsOf(spec).map((flag) => zshOption(flag)),
    ...zshPositionals(spec),
  ].map((line) => `    ${line}`);
  return [
    `_afkctl_cmd_${spec.name}() {`,
    "  _arguments -S \\",
    specs.join(" \\\n"),
    "}",
    "",
  ];
}

// サーバーから引く候補。`afkctl __complete` の出力は、1行に `値<タブ>説明`。
function zshDynamic(name: string, kind: string, message: string): string[] {
  return [
    `_afkctl_${name}() {`,
    "  local -a values displays",
    "  local line",
    `  for line in "\${(@f)$(command afkctl ${COMPLETE_COMMAND} ${kind} 2>/dev/null)}"; do`,
    "    [[ -n $line ]] || continue",
    "    values+=(\"${line%%$'\\t'*}\")",
    "    displays+=(\"${line%%$'\\t'*}  ${line#*$'\\t'}\")",
    "  done",
    `  _wanted -V ${name} expl ${shellQuote(message)} compadd -d displays -a values`,
    "}",
    "",
  ];
}

function zshScript(commands: readonly CommandSpec[]): string[] {
  const names = commandNames(commands);
  const described = [
    ...commands.map((command) => [command.name, command.summary] as const),
    [HELP_COMMAND.name, HELP_COMMAND.summary] as const,
  ].map(
    ([name, summary]) => `    ${shellQuote(`${zshField(name)}:${summary}`)}`,
  );
  return [
    "#compdef afkctl",
    `# ${HEADER}`,
    "",
    "(( $+functions[compdef] )) && compdef _afkctl afkctl",
    "",
    ...DYNAMIC_KINDS.flatMap((kind) =>
      zshDynamic(DYNAMIC[kind].name, kind, DYNAMIC[kind].message),
    ),
    "_afkctl_commands() {",
    "  local -a commands",
    "  commands=(",
    ...described,
    "  )",
    "  _describe -t commands 'afkctl のコマンド' commands",
    "}",
    "",
    ...[...commands, helpSpec(commands)].flatMap(zshCommandFunction),
    "_afkctl() {",
    '  local curcontext="$curcontext" state state_descr line ret=1',
    "  typeset -A opt_args",
    "  _arguments -C \\",
    // ヘルプと版は、ほかのオプションと語を受けず、これだけで終わる。
    ...TOP_FLAGS.map(
      (flag) =>
        `    ${zshOption(flag, flag === NO_COLOR_FLAG ? "--no-color" : "- *")} \\`,
    ),
    "    '1: :->command' \\",
    "    '*:: :->args' && ret=0",
    "  case $state in",
    "    command)",
    "      _afkctl_commands && ret=0",
    "      ;;",
    "    args)",
    '      curcontext="${curcontext%:*:*}:afkctl-$words[1]:"',
    "      case $words[1] in",
    ...names.map((name) => `        ${name}) _afkctl_cmd_${name} && ret=0 ;;`),
    "      esac",
    "      ;;",
    "  esac",
    "  return ret",
    "}",
    "",
    'if [ "$funcstack[1]" = "_afkctl" ]; then',
    '  _afkctl "$@"',
    "fi",
  ];
}

// ---- bash ----

// 固定の候補を、`compgen -W` に渡す語にする。
function bashWords(words: readonly string[]): string {
  return shellQuote(words.join(" "));
}

// 位置で渡す値の候補を出す文。
function bashPositional(spec: HelpSource): string[] {
  const [slot] = spec.positionals;
  const candidates = slot?.candidates;
  if (isDynamic(candidates)) {
    return [`      __afkctl_dynamic ${candidates} "$cur"`];
  }
  if (candidates === "file")
    return ['      COMPREPLY=($(compgen -f -- "$cur"))'];
  if (candidates === undefined) return [];
  return [
    `      COMPREPLY=($(compgen -W ${bashWords(choiceValues(candidates))} -- "$cur"))`,
  ];
}

// 値を取るオプションの、値の候補を出す文。値を取らないオプションと、自由な文のオプションは、候補を出さない。
function bashValue(flag: Flag): string[] {
  if (flag.placeholder === undefined) return [];
  const pattern = namesOf(flag).join("|");
  const { candidates } = flag;
  if (isDynamic(candidates)) {
    return [
      `        ${pattern}) __afkctl_dynamic ${candidates} "$cur"; return 0 ;;`,
    ];
  }
  if (candidates === "file") {
    return [`        ${pattern}) __afkctl_files "$cur"; return 0 ;;`];
  }
  if (candidates === undefined) return [`        ${pattern}) return 0 ;;`];
  return [
    `        ${pattern}) COMPREPLY=($(compgen -W ${bashWords(choiceValues(candidates))} -- "$cur")); return 0 ;;`,
  ];
}

function bashCommandCase(spec: HelpSource): string[] {
  const flags = flagsOf(spec);
  const options = flags.flatMap(namesOf);
  return [
    `    ${spec.name})`,
    '      case "$prev" in',
    ...flags.flatMap(bashValue),
    "      esac",
    "      if [[ $cur == -* ]]; then",
    `        COMPREPLY=($(compgen -W ${bashWords(options)} -- "$cur"))`,
    "        return 0",
    "      fi",
    ...bashPositional(spec),
    "      ;;",
  ];
}

function bashScript(commands: readonly CommandSpec[]): string[] {
  const names = commandNames(commands);
  const top = [...names, ...TOP_FLAGS.flatMap(namesOf)];
  return [
    `# ${HEADER}`,
    "",
    "# 空白やシェルの記号を含む値を、シェルに読める形に直して、REPLY に入れる。",
    "# `printf %q` は使わない。bash 3.2（macOS の /bin/bash）は、日本語などを $'\\343…' の形にしてしまう。",
    "# 非 ASCII の文字は、そのまま残す。候補ごとに外部のコマンドを呼ばない。",
    "__afkctl_quote() {",
    "  local text=$1 char",
    "  text=${text//\\\\/\\\\\\\\}",
    `  for char in ' ' '"' "'" '\`' '$' '!' '&' '|' ';' '<' '>' '(' ')' '*' '?' '[' ']' '{' '}' '~' '#' '^'; do`,
    '    text=${text//"$char"/\\\\"$char"}',
    "  done",
    "  REPLY=$text",
    "}",
    "",
    "# サーバーから引いた候補を、COMPREPLY に追加する。`afkctl __complete` の出力は、1行に `値<タブ>説明`。",
    "# 打ちかけの語は、引用符と \\ を除いてから、値の頭と比べる。サーバーが止まっていても、何も出さずに戻る。",
    "__afkctl_dynamic() {",
    "  local line value typed=${2//\\\\/}",
    "  typed=${typed#[\\\"\\']}",
    "  while IFS= read -r line; do",
    `    value=\${line%%$'\\t'*}`,
    '    [[ $value == "$typed"* ]] || continue',
    '    __afkctl_quote "$value"',
    '    COMPREPLY+=("$REPLY")',
    `  done < <(command afkctl ${COMPLETE_COMMAND} "$1" 2>/dev/null)`,
    "}",
    "",
    "# ファイル名を補完する。bash 4 以上では、フォルダに / を付ける。",
    "__afkctl_files() {",
    "  type compopt >/dev/null 2>&1 && compopt -o filenames",
    '  COMPREPLY=($(compgen -f -- "$1"))',
    "}",
    "",
    "_afkctl() {",
    "  local cur prev cmd i",
    "  COMPREPLY=()",
    "  cur=${COMP_WORDS[COMP_CWORD]}",
    "  prev=${COMP_WORDS[COMP_CWORD-1]}",
    "  cmd=",
    "  for ((i = 1; i < COMP_CWORD; i++)); do",
    "    if [[ ${COMP_WORDS[i]} != -* ]]; then",
    "      cmd=${COMP_WORDS[i]}",
    "      break",
    "    fi",
    "  done",
    "  if [[ -z $cmd ]]; then",
    `    COMPREPLY=($(compgen -W ${bashWords(top)} -- "$cur"))`,
    "    return 0",
    "  fi",
    '  case "$cmd" in',
    ...[...commands, helpSpec(commands)].flatMap(bashCommandCase),
    "  esac",
    "  return 0",
    "}",
    "",
    "complete -F _afkctl afkctl",
  ];
}

/**
 * シェルの補完のスクリプトを作る。
 *
 * コマンドの定義(名前、説明、オプションの短い名前と長い名前、値の候補)から作るので、ヘルプと食い違わない。
 * タスクの番号とプロダクトの名前は、`afkctl __complete` が、補完のたびにサーバーから引く。
 *
 * @param shell 出すシェル。
 * @param commands コマンドの定義。ヘルプに出る順。
 * @returns スクリプトの行。
 */
export function renderCompletion(
  shell: Shell,
  commands: readonly CommandSpec[],
): string[] {
  switch (shell) {
    case "zsh":
      return zshScript(commands);
    case "bash":
      return bashScript(commands);
  }
}
