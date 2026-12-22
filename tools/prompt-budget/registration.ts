import {
  type Argument,
  type CallExpression,
  type Expression,
  parseSync,
} from "@swc/core";

/** 読んだソースのファイル。 */
export type SourceFile = { readonly path: string; readonly text: string };

const PROMPTS_FILE = /-prompts\.ts$/;
const PROMPT_NAME = /(?:Prompt|_PROMPT)$/;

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

type Constants = ReadonlyMap<string, readonly Expression[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// 構文木のすべての節を、上から順に訪ねる。
function visit(node: unknown, found: (node: Record<string, unknown>) => void) {
  if (Array.isArray(node)) {
    for (const child of node) visit(child, found);
  } else if (isRecord(node)) {
    found(node);
    for (const child of Object.values(node)) visit(child, found);
  }
}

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

// 式の値に、その場で書いた文が入るか。空白だけの文は、つなぎなので数えない。
// ほかの関数に渡す引数は見ない。関数が返す文は、その関数の場所で確かめる。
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
    case "CallExpression":
      // `[…].join("\n")` のように、文を並べてつなぐ書き方。
      return (
        expression.callee.type === "MemberExpression" &&
        inner(expression.callee.object)
      );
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

// 頼みの文を返す関数を、その場で書いた式か。返す式のどれかに、その場で書いた文があるかを答える。
function returnsText(value: Expression, constants: Constants): boolean {
  if (value.type !== "ArrowFunctionExpression") {
    return writesText(value, constants);
  }
  // 文を並べた本体の節の種類は、型の宣言(`BlockStatement`)と実際の値が違うので、欄で見分ける。
  if (!("stmts" in value.body)) {
    return returnsText(value.body, constants);
  }
  let written = false;
  visit(value.body, (node) => {
    const { argument } = node;
    if (node["type"] === "ReturnStatement" && isExpression(argument)) {
      written ||= writesText(argument, constants);
    }
  });
  return written;
}

// `prompt: …` の欄の値。起動を挟む関数(`askInForm` など)は、頼みの文をこの欄で受け取る。
function promptFieldOf(node: Record<string, unknown>): Expression | undefined {
  const { type, key, value } = node;
  return type === "KeyValueProperty" &&
    isRecord(key) &&
    key["value"] === "prompt" &&
    isExpression(value)
    ? value
    : undefined;
}

// ファイルの中の変数と、その初めの値。同じ名前の変数は、区別せずにすべて持つ。
function constantsOf(tree: unknown): Constants {
  const constants = new Map<string, Expression[]>();
  visit(tree, (node) => {
    const { id, init } = node;
    if (
      node["type"] !== "VariableDeclarator" ||
      !isRecord(id) ||
      typeof id["value"] !== "string" ||
      !isExpression(init)
    ) {
      return;
    }
    constants.set(id["value"], [...(constants.get(id["value"]) ?? []), init]);
  });
  return constants;
}

function launchMessage(path: string, place: string): string {
  return `${path}: ${place} に、文を直に書いて渡しています。文を *-prompts.ts に移してください。`;
}

/**
 * セッションの起動に、文を直に書いて渡している所を探す。測る対象から漏れるためである。
 *
 * 起動のメソッドの最初の引数と、起動を挟む関数に渡す `prompt` の欄を見る。
 * 同じファイルの変数に置いた文と、条件や結合で組み立てた文も探す。ほかの関数が返す文は、見ない。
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
      const field = promptFieldOf(node);
      if (field !== undefined && returnsText(field, constants)) {
        messages.push(launchMessage(file.path, "prompt の欄"));
      }
      if (!isCall(node)) return;
      const method = methodOf(node.callee);
      const prompt: Argument | undefined = node.arguments[0];
      if (
        method !== undefined &&
        LAUNCHES.has(method) &&
        prompt !== undefined &&
        writesText(prompt.expression, constants)
      ) {
        messages.push(launchMessage(file.path, method));
      }
    });
    return messages;
  });
}
