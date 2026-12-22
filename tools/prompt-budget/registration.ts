import { type CallExpression, type Expression, parseSync } from "@swc/core";

/** 読んだソースのファイル。 */
export type SourceFile = { readonly path: string; readonly text: string };

const PROMPTS_FILE = /-prompts\.ts$/;
const PROMPT_NAME = /(?:Prompt|_PROMPT)$/;
// 頼みの文か、それを作る関数を受け取る欄の名前。環境変数の `GIT_TERMINAL_PROMPT` などは含まない。
const PROMPT_FIELD = /^(?:prompt|\w*Prompt)$/;

// 型だけの export は、実行時に残らないので、含まない。
function exportsOf(file: SourceFile): readonly string[] {
  return new Bun.Transpiler({ loader: "ts" }).scan(file.text).exports;
}

/**
 * `*-prompts.ts` の export のうち、測る対象にも、頼みの部品の一覧にもないものを探す。
 *
 * @param files サーバーのソース。
 * @param registered 対象と部品の名前。
 * @returns 見つけたものごとの、直し方を含む文。
 */
export function unregisteredPrompts(
  files: readonly SourceFile[],
  registered: ReadonlySet<string>,
): string[] {
  return files
    .filter(({ path }) => PROMPTS_FILE.test(path))
    .flatMap((file) =>
      exportsOf(file)
        .filter((name) => !registered.has(name))
        .map(
          (name) =>
            `${file.path}: ${name} の長さを測っていません。tools/prompt-budget/prompt-targets.ts に足すか、それだけではエージェントに渡らない部品なら、理由を添えて tools/prompt-budget/parts.ts に足してください。`,
        ),
    );
}

/**
 * 登録した名前のうち、`*-prompts.ts` のどこにも export がないものを探す。
 *
 * @param files サーバーのソース。
 * @param registered 対象と部品の名前。
 */
export function staleNames(
  files: readonly SourceFile[],
  registered: ReadonlySet<string>,
): string[] {
  const exported = new Set(
    files.filter(({ path }) => PROMPTS_FILE.test(path)).flatMap(exportsOf),
  );
  return [...registered].filter((name) => !exported.has(name));
}

/**
 * 頼みの文の名前(`Prompt` か `_PROMPT` で終わる)の export を、`*-prompts.ts` の外から探す。
 *
 * @param files サーバーのソース。
 * @param allowed 頼みの文を返さないので、外にあってよい名前。
 * @returns 見つけたものごとの、直し方を含む文。
 */
export function misplacedPrompts(
  files: readonly SourceFile[],
  allowed: ReadonlySet<string>,
): string[] {
  return files
    .filter(({ path }) => !PROMPTS_FILE.test(path))
    .flatMap((file) =>
      exportsOf(file)
        .filter((name) => PROMPT_NAME.test(name) && !allowed.has(name))
        .map(
          (name) =>
            `${file.path}: ${name} を *-prompts.ts に移してください。頼みの文でなければ、理由を添えて tools/prompt-budget/parts.ts の NOT_PROMPTS に足してください。`,
        ),
    );
}

// セッションを起こすメソッド。最初の引数が、エージェントに渡す文である。
const LAUNCHES: ReadonlySet<string> = new Set([
  "work",
  "read",
  "answer",
  "answerKeepingCache",
]);

// 起動を挟む関数のうち、頼みの文を作る関数を、欄でなく引数で受け取るものと、その引数の位置。
const LAUNCH_WRAPPERS: ReadonlyMap<string, number> = new Map([
  ["askPrText", 1],
  ["investigate", 1],
  ["reviewPullRequest", 1],
]);

type Constants = ReadonlyMap<string, readonly Expression[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// 構文木のすべての節を、上から順に訪ねる。`skips` が真を返す節は、中も含めて訪ねない。
function visit(
  node: unknown,
  found: (node: Record<string, unknown>) => void,
  skips: (node: Record<string, unknown>) => boolean = () => false,
) {
  if (Array.isArray(node)) {
    for (const child of node) visit(child, found, skips);
  } else if (isRecord(node) && !skips(node)) {
    found(node);
    for (const child of Object.values(node)) visit(child, found, skips);
  }
}

// 自分の `return` を持つ節。
const FUNCTIONS: ReadonlySet<unknown> = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
  "MethodProperty",
  "GetterProperty",
  "ClassMethod",
  "PrivateMethod",
]);

function isExpression(value: unknown): value is Expression {
  return isRecord(value) && typeof value["type"] === "string";
}

function isCall(node: Record<string, unknown>): node is CallExpression & {
  readonly [key: string]: unknown;
} {
  return node["type"] === "CallExpression";
}

// 呼び出すメソッドの名前。メソッドの呼び出しでなければ undefined。`?.` を挟む呼び出しも読む。
function methodOf(callee: unknown): string | undefined {
  if (!isRecord(callee)) return undefined;
  if (callee["type"] === "OptionalChainingExpression") {
    return methodOf(callee["base"]);
  }
  const { property } = callee;
  return callee["type"] === "MemberExpression" &&
    isRecord(property) &&
    typeof property["value"] === "string"
    ? property["value"]
    : undefined;
}

// 式の値に、その場で書いた文が入るか。関数の式は、返す文を見る。空白だけの文は、つなぎなので数えない。
// 同じファイルの関数の呼び出しは、その関数が返す文を見る。ほかのファイルの関数が返す文と、関数に渡す引数は見ない。
function writesText(expression: Expression, constants: Constants): boolean {
  const inner = (one: Expression) => writesText(one, constants);
  switch (expression.type) {
    case "StringLiteral":
      return expression.value.trim() !== "";
    case "TemplateLiteral":
      return (
        expression.quasis.some(
          (quasi) => (quasi.cooked ?? quasi.raw).trim() !== "",
        ) ||
        expression.expressions.some((one) => isExpression(one) && inner(one))
      );
    case "ParenthesisExpression":
    case "TsAsExpression":
    case "TsSatisfiesExpression":
    case "TsConstAssertion":
      return inner(expression.expression);
    case "AwaitExpression":
      return inner(expression.argument);
    case "ConditionalExpression":
      return inner(expression.consequent) || inner(expression.alternate);
    case "BinaryExpression":
      return inner(expression.left) || inner(expression.right);
    case "ArrayExpression":
      return expression.elements.some(
        (element) => element !== undefined && inner(element.expression),
      );
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return returnsText(expression.body, constants);
    case "CallExpression":
      // `[…].join("\n")` のように、文を並べてつなぐ書き方は、並べた文を見る。
      return expression.callee.type === "MemberExpression"
        ? inner(expression.callee.object)
        : expression.callee.type === "Identifier" && inner(expression.callee);
    case "Identifier": {
      const values = constants.get(expression.value) ?? [];
      // 自分を指す定数で、止まらなくならないように、一度見た名前は外す。
      const rest = new Map(constants);
      rest.delete(expression.value);
      return values.some((value) => writesText(value, rest));
    }
    default:
      return false;
  }
}

// 関数の本体が返す式のどれかに、その場で書いた文が入るか。本体は、式1つか、文を並べた節である。
// 本体の中の、別の関数の `return` は、この関数が返す文ではないので、数えない。
function returnsText(body: unknown, constants: Constants): boolean {
  if (!isRecord(body)) return false;
  // 文を並べた本体の節の種類は、型の宣言(`BlockStatement`)と実際の値が違うので、欄で見分ける。
  if (!("stmts" in body)) {
    return isExpression(body) && writesText(body, constants);
  }
  let written = false;
  visit(
    body,
    (node) => {
      const { argument } = node;
      if (node["type"] === "ReturnStatement" && isExpression(argument)) {
        written ||= writesText(argument, constants);
      }
    },
    (node) => FUNCTIONS.has(node["type"]),
  );
  return written;
}

// 関数の宣言とメソッドを、同じ引数と本体を持つ関数の式とみなす。
function asFunctionExpression(
  node: Record<string, unknown>,
): Expression | undefined {
  const expression: unknown = { ...node, type: "FunctionExpression" };
  return isExpression(expression) ? expression : undefined;
}

// 頼みの文か、それを作る関数と、それを渡す場所の名前(欄か、呼び出す関数)。
type Handed = { readonly name: string; readonly prompt: Expression };

// オブジェクトの、頼みの文の欄(`PROMPT_FIELD`)。起動を挟む関数(`askInForm` など)と、文書ごとの違いを持つ表は、頼みの文をこの欄で受け取る。
// `prompt: …`、省略形の `{ prompt }`、メソッドの `prompt() { … }` を読む。
function promptFieldOf(property: unknown): Handed | undefined {
  if (!isRecord(property)) return undefined;
  const { type, key, value } = property;
  const shorthand = type === "Identifier";
  const name = shorthand ? value : isRecord(key) ? key["value"] : undefined;
  if (typeof name !== "string" || !PROMPT_FIELD.test(name)) return undefined;
  const prompt = shorthand
    ? property
    : type === "MethodProperty"
      ? asFunctionExpression(property)
      : value;
  return isExpression(prompt) ? { name, prompt } : undefined;
}

function promptFieldsOf(node: Record<string, unknown>): Handed[] {
  const { type, properties } = node;
  if (type !== "ObjectExpression" || !Array.isArray(properties)) return [];
  return properties.flatMap(
    (property: unknown) => promptFieldOf(property) ?? [],
  );
}

// 呼び出しが受け取る、頼みの文か、それを返す関数と、呼び出す名前。起動でなければ undefined。
function launchOf(node: Record<string, unknown>): Handed | undefined {
  if (!isCall(node)) return undefined;
  const { callee } = node;
  const method = methodOf(callee);
  const name = callee.type === "Identifier" ? callee.value : method;
  if (name === undefined) return undefined;
  const index =
    method === undefined
      ? LAUNCH_WRAPPERS.get(name)
      : LAUNCHES.has(method)
        ? 0
        : undefined;
  const prompt = index === undefined ? undefined : node.arguments[index];
  return prompt === undefined ? undefined : { name, prompt: prompt.expression };
}

// ファイルの中の変数と、その初めの値。宣言した関数も入れる。同じ名前のものは、区別せずにすべて持つ。
function constantsOf(tree: unknown): Constants {
  const constants = new Map<string, Expression[]>();
  const add = (id: unknown, value: unknown) => {
    if (!isRecord(id) || typeof id["value"] !== "string") return;
    if (!isExpression(value)) return;
    constants.set(id["value"], [...(constants.get(id["value"]) ?? []), value]);
  };
  visit(tree, (node) => {
    if (node["type"] === "VariableDeclarator") add(node["id"], node["init"]);
    if (node["type"] === "FunctionDeclaration") {
      add(node["identifier"], asFunctionExpression(node));
    }
  });
  return constants;
}

// 関数の、`index` 番目の引数の名前。アロー関数の引数は、`pat` に包まれずに並ぶ。
function parameterName(declared: unknown, index: number): unknown {
  if (!isRecord(declared) || !Array.isArray(declared["params"])) {
    return undefined;
  }
  const parameter: unknown = declared["params"][index];
  if (!isRecord(parameter)) return undefined;
  const pattern = parameter["pat"] ?? parameter;
  return isRecord(pattern) ? pattern["value"] : undefined;
}

/**
 * `LAUNCH_WRAPPERS` のうち、実物の関数と合わなくなったものを探す。合わないと、`literalLaunches` が見落とすためである。
 *
 * 宣言がないものと、書いた位置の引数の名前が `prompt` でないものを見つける。
 *
 * @param files サーバーのソース。
 * @returns 見つけたものごとの、直し方を含む文。
 */
export function staleWrappers(files: readonly SourceFile[]): string[] {
  const declarations = files.map((file) =>
    constantsOf(parseSync(file.text, { syntax: "typescript" })),
  );
  return [...LAUNCH_WRAPPERS]
    .filter(([name, index]) => {
      const declared = declarations.flatMap((one) => one.get(name) ?? []);
      return (
        declared.length === 0 ||
        declared.some((one) => parameterName(one, index) !== "prompt")
      );
    })
    .map(
      ([name, index]) =>
        `${name}: 引数 ${index}(0 から数える)が prompt である宣言がありません。tools/prompt-budget/registration.ts の LAUNCH_WRAPPERS を、今の名前と引数の位置に直してください。`,
    );
}

function launchMessage(path: string, place: string): string {
  return `${path}: ${place} に、文を直に書いて渡しています(同じファイルの関数が返す文も含みます)。文を *-prompts.ts に移してください。`;
}

/**
 * セッションの起動に、文を直に書いて渡している所を探す。測る対象から漏れるためである。
 *
 * 起動のメソッドの最初の引数と、名前が `prompt` か `Prompt` で終わる欄と、起動を挟む関数の引数(`LAUNCH_WRAPPERS`)を見る。
 * 同じファイルの変数に置いた文と、同じファイルの関数が返す文と、条件や結合で組み立てた文も探す。
 * ほかのファイルの関数が返す文と、関数に渡す引数は、見ない。
 *
 * @param files サーバーのソース。
 * @returns 見つけたファイルとメソッドごとの、直し方を含む文。
 */
export function literalLaunches(files: readonly SourceFile[]): string[] {
  return files.flatMap((file) => {
    const tree = parseSync(file.text, { syntax: "typescript" });
    const constants = constantsOf(tree);
    const messages: string[] = [];
    visit(tree, (node) => {
      for (const field of promptFieldsOf(node)) {
        if (writesText(field.prompt, constants)) {
          messages.push(launchMessage(file.path, `${field.name} の欄`));
        }
      }
      const launch = launchOf(node);
      if (launch !== undefined && writesText(launch.prompt, constants)) {
        messages.push(launchMessage(file.path, launch.name));
      }
    });
    return messages;
  });
}
