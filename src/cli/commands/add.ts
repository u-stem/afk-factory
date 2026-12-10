import type { AddInput, Product, WorkItemDetail } from "@/cli/client";
import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  checkEditAlone,
  DEFAULT_KIND,
  editDescription,
  editOption,
  fieldErrorsFailure,
  JSON_OPTION,
  KIND_CHOICES,
  parseKind,
  readDescription,
  requireTerminal,
} from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { type CliError, failure, usageError } from "@/cli/errors";
import { type Safe, toSafe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { nameOf, resolveProduct } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";
import {
  descriptionTemplate,
  finishDescription,
} from "@/shared/description-template";
import { sourceLabel } from "@/shared/source-label";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// プロダクトの指定。`--product` は選び、`--no-product` は未定にする。どちらもなければ、プロダクトが1つのときだけ、それを選ぶ。
async function chooseProduct(
  args: ParsedArgs,
  context: Context,
): Promise<{
  readonly product: Safe<Product> | undefined;
  readonly implied: boolean;
}> {
  const text = stringOption(args, "product");
  const none = flagOption(args, "no-product");
  if (text !== undefined && none) {
    throw usageError(
      "--product と --no-product は、どちらか一方だけ付けてください。",
    );
  }
  if (none) return { product: undefined, implied: false };
  const products = toSafe(await context.api.listProducts());
  if (text !== undefined) {
    return { product: resolveProduct(products, text), implied: false };
  }
  // 画面の追加のダイアログと同じく、プロダクトが1つだけなら、それを選ぶ。
  const [only, ...others] = products;
  return only !== undefined && others.length === 0
    ? { product: only, implied: true }
    : { product: undefined, implied: false };
}

// 足した項目を読み戻す。読めなければ undefined。足すのは済んでいるので、読めないことでは失敗にしない。
async function readBack(
  context: Context,
  id: string,
): Promise<Safe<WorkItemDetail> | undefined> {
  try {
    const detail = await context.api.getWorkItem(id);
    return detail === undefined ? undefined : toSafe(detail);
  } catch {
    // 理由は問わない。足すのは済んでいて、読み戻せなかったことで失敗にすると、やり直しで二重に足してしまう。
    return undefined;
  }
}

// 保留にならなかった項目を、すぐ止める手。待機中なら保留に、進行中なら一時停止にする。
function remedyFor(added: Safe<WorkItemDetail>): string[] {
  switch (added.status) {
    case "todo":
      return [`すぐ保留にするには: afkctl hold ${added.number}`];
    case "running":
      return [`すぐ止めるには: afkctl pause ${added.number}`];
    default:
      return [];
  }
}

// 古いサーバーは、知らない `hold` と `source` を黙って捨て、待機中の項目を作る。
// 頼んだとおりに足せたかを、読み戻した項目で確かめ、食い違いを失敗の文にする。
function mismatch(
  added: Safe<WorkItemDetail>,
  holdRequested: boolean,
  json: boolean,
): CliError | undefined {
  const problems: string[] = [];
  const hints: string[] = [];
  if (holdRequested && added.status !== "on_hold") {
    problems.push(
      `保留で足すよう頼みましたが、${nameOf(added)}は「${STATUS_LABELS[added.status]}」になりました。`,
    );
    hints.push(
      "自動進行が入っていると、このまま着手されることがあります。",
      ...remedyFor(added),
    );
  }
  if (added.source !== "cli") {
    problems.push(
      `追加元が CLI として記録されませんでした（記録された追加元: ${sourceLabel(added.source) ?? "画面"}）。`,
    );
  }
  const [first, ...others] = problems;
  if (first === undefined) return undefined;
  hints.unshift(...others);
  // `--json` は、失敗では何も出さない。足した項目は残るので、手を打てるよう、ID は失敗の文に添える。
  if (json) hints.push(`足した項目の ID: ${added.id}`);
  hints.push(
    "サーバーが古い版のままかもしれません。git pull の後は、サーバーを再起動してください（bun start）。",
  );
  return failure(first, hints.join("\n"));
}

// 足した項目の画面の URL。端末では、押して開ける。
function printScreen(context: Context, id: string): void {
  println(
    context,
    context.style.dim(`画面: ${screenUrl(context.baseUrl, id)}`),
  );
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const title = takeOne(addCommand, args.positionals);
  const kindText = stringOption(args, "kind");
  const kind = kindText === undefined ? DEFAULT_KIND : parseKind(kindText);
  checkEditAlone(args);
  const edit = flagOption(args, "edit");
  if (edit) requireTerminal(context);
  const description = edit ? undefined : await readDescription(args, context);
  const { product, implied } = await chooseProduct(args, context);
  const hold = flagOption(args, "hold");
  // エディタは、ほかの指定を確かめた後に開く。書いた後で、指定の誤りで捨てることにならないようにする。
  // エディタは、種別のテンプレートから始める。案内の行と、中身のない節は、送る前に取り除く。
  const written = edit
    ? finishDescription(
        (await editDescription(context, descriptionTemplate(kind))).text,
      )
    : description;
  const input: AddInput = {
    title,
    kind,
    description: written ?? "",
    productId: product?.id ?? null,
    repository: stringOption(args, "repo") ?? null,
  };

  const result = await context.api.addWorkItem(input, hold);
  if (result.kind === "invalid") {
    throw fieldErrorsFailure(toSafe(result.errors));
  }

  // 足すのは済んでいる。番号と、実際の状態は、読み戻して知る。読めなくても、足したことは伝え、やり直しで二重に足さないようにする。
  const added = await readBack(context, result.id);
  if (added === undefined) {
    if (context.json) {
      printJson(context, { id: result.id });
    } else {
      println(
        context,
        `「${toOneLine(title)}」(${toSafe(result.id)})を追加しました（${KIND_LABELS[kind]}）。`,
      );
      printScreen(context, result.id);
    }
    if (hold) {
      context.io.err(
        "保留で足すよう頼みましたが、足した項目を読み戻せなかったので、保留になったかは確かめていません。afkctl list で確かめてください。\n",
      );
    }
    return;
  }
  if (!context.json) {
    // 画面に出す状態と種別は、頼んだ値ではなく、サーバーが記録した値にする。
    println(
      context,
      `${nameOf(added)}を追加しました（${KIND_LABELS[added.kind]}、${STATUS_LABELS[added.status]}）。`,
    );
    if (product !== undefined) {
      if (implied) {
        // 頼んでいないのに選んだことは、結果ではなく、確かめるための知らせなので、標準エラーに書く。
        advise(
          context,
          `プロダクト: ${toOneLine(product.name)}（プロダクトが1つだけなので、選びました）`,
        );
      } else {
        println(
          context,
          context.style.dim(`プロダクト: ${toOneLine(product.name)}`),
        );
      }
    }
    printScreen(context, added.id);
  }
  const problem = mismatch(added, hold, context.json);
  if (problem !== undefined) throw problem;
  // `--json` の標準出力は、終了コード 0 のときだけ書く。頼んだとおりに足せなかったときは、書かずに失敗にする。
  if (context.json) printJson(context, { id: result.id });
}

export const addCommand: CommandSpec = {
  name: "add",
  group: "足す・直す",
  summary: "作業項目を足す",
  positionals: [{ name: "タイトル", joined: true }],
  options: {
    kind: {
      type: "string",
      short: "k",
      value: "種別",
      description: "feature(既定)、bug、chore、setup、investigation",
      candidates: KIND_CHOICES,
    },
    product: {
      type: "string",
      short: "p",
      value: "プロダクト",
      description: "属するプロダクト。1つだけなら省ける",
      candidates: "product",
    },
    "no-product": {
      type: "boolean",
      description: "プロダクトを選ばない（未定にする）",
    },
    repo: {
      type: "string",
      value: "owner/name",
      description: "使うリポジトリ。プロダクトのリポジトリから選ぶ",
    },
    description: {
      type: "string",
      short: "d",
      value: "文",
      description: "説明（Markdown）。- で始まる文は = でつなぐ",
    },
    "description-file": {
      type: "string",
      short: "F",
      value: "パス",
      description: "説明を読むファイル。- なら標準入力から読む",
      candidates: "file",
    },
    edit: editOption("エディタ（VISUAL か EDITOR）で説明を書く"),
    hold: {
      type: "boolean",
      description: "保留で足す。自動進行でも、見るまで始まらない",
    },
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl add ログインのエラーを直す --kind bug", "種別を選んで足す"],
    ["afkctl add 在庫の表示を直す --product ストア --hold", "保留で足す"],
    [
      "afkctl add 仕様を実装する --description-file spec.md",
      "説明をファイルから読む",
    ],
    [
      "cat spec.md | afkctl add 仕様を実装する --description-file -",
      "説明を標準入力から読む",
    ],
    ["afkctl add 仕様を実装する --edit", "説明をエディタで書く"],
    [
      "afkctl add -- -fix の挙動を直す",
      "- で始まるタイトルは、-- の後ろに書く",
    ],
  ],
  run,
};
