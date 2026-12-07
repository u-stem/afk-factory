import type { AddInput, Product } from "@/cli/client";
import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  DEFAULT_KIND,
  fieldErrorsFailure,
  JSON_OPTION,
  parseKind,
  readDescription,
} from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import { nameOf, resolveProduct } from "@/cli/resolve";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// プロダクトの指定。`--product` は選び、`--no-product` は未定にする。どちらもなければ、プロダクトが1つのときだけ、それを選ぶ。
async function chooseProduct(
  args: ParsedArgs,
  context: Context,
): Promise<{
  readonly product: Product | undefined;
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
  const products = await context.api.listProducts();
  if (text !== undefined) {
    return { product: resolveProduct(products, text), implied: false };
  }
  // 画面の追加のダイアログと同じく、プロダクトが1つだけなら、それを選ぶ。
  const [only, ...others] = products;
  return only !== undefined && others.length === 0
    ? { product: only, implied: true }
    : { product: undefined, implied: false };
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const title = takeOne(addCommand, args.positionals);
  const kindText = stringOption(args, "kind");
  const kind = kindText === undefined ? DEFAULT_KIND : parseKind(kindText);
  const description = await readDescription(args, context);
  const { product, implied } = await chooseProduct(args, context);
  const hold = flagOption(args, "hold");
  const input: AddInput = {
    title,
    kind,
    description: description ?? "",
    productId: product?.id ?? null,
    repository: stringOption(args, "repo") ?? null,
  };

  const result = await context.api.addWorkItem(input, hold);
  if (result.kind === "invalid") throw fieldErrorsFailure(result.errors);
  if (context.json) return printJson(context, { id: result.id });

  // 番号は、足した後にサーバーが決める。読めなければ、ID で知らせる。
  const added = await context.api.getWorkItem(result.id);
  const name =
    added === undefined
      ? `「${toOneLine(title)}」(${result.id})`
      : nameOf(added);
  const state = STATUS_LABELS[hold ? "on_hold" : "todo"];
  println(context, `${name}を追加しました（${KIND_LABELS[kind]}、${state}）。`);
  if (product !== undefined) {
    println(
      context,
      context.style.dim(
        implied
          ? `プロダクト: ${toOneLine(product.name)}（プロダクトが1つだけなので、選びました）`
          : `プロダクト: ${toOneLine(product.name)}`,
      ),
    );
  }
}

export const addCommand: CommandSpec = {
  name: "add",
  group: "足す・直す",
  summary: "作業項目を足す",
  positionals: [{ name: "タイトル", joined: true }],
  options: {
    kind: {
      type: "string",
      value: "種別",
      description: "機能 (feature)、不具合 (bug)、改善 (chore)。省くと feature",
    },
    product: {
      type: "string",
      value: "プロダクト",
      description:
        "属するプロダクト（名前か ID）。プロダクトが1つだけなら、省くとそれを選ぶ",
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
      value: "文",
      description: "説明（Markdown）",
    },
    "description-file": {
      type: "string",
      value: "パス",
      description: "説明を読むファイル。- なら標準入力から読む",
    },
    hold: {
      type: "boolean",
      description: "保留で足す。自動進行が入っていても、見るまで始まらない",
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
  ],
  run,
};
