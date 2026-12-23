// 契約の確かめが、gh に渡してよい引数の決まり。読むだけの呼び出しを、形で許す。
// ここに当たらない呼び出しは、すべて断る。書く呼び出しは、足し忘れではなく、形が許されないことで断られる。

/** 引数を断る理由。許すときは undefined。 */
export type Refusal = string | undefined;

// `-R owner/name` などの、値を1つ取るオプション。`gh pr` と `gh issue` の読み出しが使うものだけである。
const SUBCOMMAND_OPTIONS: ReadonlySet<string> = new Set([
  "-R",
  "--json",
  "--head",
  "--state",
  "--limit",
]);

const READ_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "pr view",
  "pr diff",
  "pr list",
  "issue view",
]);

const AUTH_STATUS = "auth status --hostname github.com --active";

// REST のパス。`repos/` の下だけを読む。
const REST_PATH = /^repos\/[^\s]+$/;

// ジョブのログのパス。端末の制御文字を含む答えを読む引数は、ここだけに許す。
const JOB_LOG_PATH = /^repos\/[\w.-]+\/[\w.-]+\/actions\/jobs\/\d+\/logs$/;

// `-f` と `-F` の組を読む。組でないものがあれば undefined。
function fieldsOf(
  args: readonly string[],
): readonly (readonly [string, string])[] | undefined {
  const fields: (readonly [string, string])[] = [];
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if ((flag !== "-f" && flag !== "-F") || value === undefined) {
      return undefined;
    }
    fields.push([flag, value]);
  }
  return fields;
}

// GraphQL は、問い合わせの文が、アダプターの読み出しの文と完全に同じものだけを通す。
function graphqlRefusal(
  args: readonly string[],
  isReadQuery: (query: string) => boolean,
): Refusal {
  const fields = fieldsOf(args);
  if (fields === undefined) return "only -f and -F pairs are allowed";
  // `-F` は、`@` で始まる値をファイルとして読む。
  if (fields.some(([flag, field]) => flag === "-F" && /^[^=]*=@/.test(field))) {
    return "-F must not read a file";
  }
  const queries = fields.filter(([, field]) => field.startsWith("query="));
  const [query] = queries;
  if (queries.length !== 1 || query === undefined) {
    return "exactly one query is needed";
  }
  return isReadQuery(query[1].slice("query=".length))
    ? undefined
    : "not a read query of the adapters";
}

// `--allow-escape-sequences` の後ろの引数を見る。
function escapesRefusal(args: readonly string[]): Refusal {
  const [option, method, path = "", ...rest] = args;
  return option === "--method" &&
    method === "GET" &&
    JOB_LOG_PATH.test(path) &&
    rest.length === 0
    ? undefined
    : "--allow-escape-sequences is only allowed to GET the log of a job";
}

function restRefusal(args: readonly string[]): Refusal {
  if (args[0] === "--allow-escape-sequences") {
    return escapesRefusal(args.slice(1));
  }
  // `--method GET` を明示したときだけ、項目を渡せる。gh は、項目があると、既定を POST にするため。
  if (args[0] === "--method") {
    const [, method, path = "", ...rest] = args;
    if (method !== "GET") return "only GET is allowed";
    if (!REST_PATH.test(path)) return "only paths under repos/ are allowed";
    const fields = fieldsOf(rest);
    return fields?.every(([flag]) => flag === "-f") === true
      ? undefined
      : "only -f pairs are allowed after the path";
  }
  const [path = "", ...flags] = args;
  if (!REST_PATH.test(path)) return "only paths under repos/ are allowed";
  return flags.every((flag) => flag === "--paginate" || flag === "--slurp")
    ? undefined
    : "only --paginate and --slurp are allowed without --method GET";
}

function subcommandRefusal(args: readonly string[]): Refusal {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (!arg.startsWith("-")) {
      // `view` と `diff` の番号。
      if (/^\d+$/.test(arg)) continue;
      return "an unknown argument";
    }
    if (!SUBCOMMAND_OPTIONS.has(arg)) return "an unknown option";
    index += 1;
  }
  return undefined;
}

/**
 * gh の呼び出しを、読むだけのものとして通すかを決める。
 *
 * @param args `gh` に渡す引数。
 * @param isReadQuery 問い合わせの文が、アダプターの読み出しの文かを答える。
 * @returns 断る理由。通すときは undefined。
 */
export function refusalOf(
  args: readonly string[],
  isReadQuery: (query: string) => boolean,
): Refusal {
  if (args.join(" ") === AUTH_STATUS) return undefined;
  const [command = "", subcommand = "", ...rest] = args;
  if (command === "api") {
    return subcommand === "graphql"
      ? graphqlRefusal(rest, isReadQuery)
      : restRefusal(args.slice(1));
  }
  return READ_SUBCOMMANDS.has(`${command} ${subcommand}`)
    ? subcommandRefusal(rest)
    : "not a read command";
}
