import type { AddInput, WorkItemDetail } from "@/cli/client";
import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  ADD_PATTERN_OPTION,
  CAUSED_BY_OPTION,
  checkEditAlone,
  chooseProduct,
  editDescription,
  editOption,
  fieldErrorsFailure,
  ITEM_FIELD_OPTIONS,
  JSON_OPTION,
  keepingWritten,
  kindOption,
  parsePattern,
  printStartAfter,
  printSwitches,
  readBack,
  readDescription,
  RECORDING_OPTION,
  remedyFor,
  requireTerminal,
  START_AFTER_OPTION,
  startAfterOption,
} from "@/cli/commands/shared";
import {
  advise,
  type Context,
  printDetail,
  printJson,
  printSuccess,
} from "@/cli/context";
import { type CliError, failure } from "@/cli/errors";
import { type Safe, toSafe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";
import { COMMAND_NAME } from "@/shared/app-name";
import {
  descriptionTemplate,
  finishDescription,
} from "@/shared/description-template";
import { sourceLabel } from "@/shared/source-label";
import {
  FIELD_LABELS,
  KIND_LABELS,
  STATUS_LABELS,
} from "@/shared/work-item-labels";

// 足した後に、サーバーが記録したかを確かめる指定。
type Requested = {
  readonly hold: boolean;
  readonly startAfter: string | undefined;
  readonly recording: boolean;
  readonly docker: boolean;
};

// 入切の指定。
const SWITCHES = ["recording", "docker"] as const;

// 古いサーバーは、知らない `hold`、`source`、`startAfter`、`recording`、`docker` を黙って捨て、着手待ちのタスクを作る。
// 頼んだとおりに足せたかを、読み戻したタスクで確かめ、食い違いを失敗の文にする。
function mismatch(
  added: Safe<WorkItemDetail>,
  { hold: holdRequested, startAfter, recording, docker }: Requested,
  json: boolean,
): CliError | undefined {
  const problems: string[] = [];
  const hints: string[] = [];
  if (holdRequested && added.status !== "on_hold") {
    problems.push(
      `保留での追加を依頼しましたが、${nameOf(added)}は「${STATUS_LABELS[added.status]}」になりました。`,
    );
    hints.push(
      "自動進行が有効だと、このまま着手されることがあります。",
      ...remedyFor(added),
    );
  }
  const unrecorded: string[] = [];
  if (startAfter !== undefined && added.startAfter !== startAfter) {
    unrecorded.push(
      `開始日時の設定を依頼しましたが、${nameOf(added)}には設定されませんでした。`,
    );
  }
  // 古いサーバーの応答には、この欄がない。切と同じに扱う。
  for (const field of SWITCHES) {
    if ({ recording, docker }[field] && !added[field]) {
      unrecorded.push(
        `「${FIELD_LABELS[field]}」を有効にするよう依頼しましたが、${nameOf(added)}に記録されませんでした。`,
      );
    }
  }
  problems.push(...unrecorded);
  // 着手した後は、どちらも変えられないので、止める手を添える。
  // 保留で足せていれば、すぐには始まらないので、止める手は要らない。
  if (unrecorded.length > 0 && !holdRequested) hints.push(...remedyFor(added));
  if (added.source !== "cli") {
    problems.push(
      `追加元が CLI として記録されませんでした（記録された追加元: ${sourceLabel(added.source) ?? "画面"}）。`,
    );
  }
  const [first, ...others] = problems;
  if (first === undefined) return undefined;
  hints.unshift(...others);
  // `--json` は、失敗では何も出さない。足したタスクは残るので、手を打てるよう、ID は失敗の文に添える。
  if (json) hints.push(`追加したタスクの ID: ${added.id}`);
  hints.push(
    "サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
  );
  return failure(first, hints.join("\n"));
}

// 足したタスクの画面の URL。端末では、押して開ける。
function printScreen(context: Context, id: string): void {
  printDetail(
    context,
    context.style.dim(`画面: ${screenUrl(context.baseUrl, id)}`),
  );
}

// 足したタスクを読み戻せなかったときに、確かめられなかった指定を、1行ずつ書く。
function warnUnverified(
  context: Context,
  id: string,
  { hold, startAfter, recording, docker }: Requested,
): void {
  if (hold) {
    context.io.err(
      `保留での追加を依頼しましたが、追加したタスクを読み戻せなかったので、保留になったかは確認していません。${COMMAND_NAME} list で確認してください。\n`,
    );
  }
  if (startAfter !== undefined) {
    context.io.err(
      `追加したタスクを読み戻せなかったので、開始日時が設定されたかは確認していません。${COMMAND_NAME} list で確認してください。\n`,
    );
  }
  // 一覧には出さない値なので、詳細で確かめてもらう。
  for (const field of SWITCHES) {
    if ({ recording, docker }[field]) {
      context.io.err(
        `追加したタスクを読み戻せなかったので、「${FIELD_LABELS[field]}」が有効になったかは確認していません。${COMMAND_NAME} show ${toSafe(id)} で確認してください。\n`,
      );
    }
  }
}

// 入切の指定のうち、送るもの。付けなければ送らず、切はサーバーの既定に任せる。
function switchesToSend({
  recording,
  docker,
}: Requested): Pick<AddInput, "recording" | "docker"> {
  return {
    ...(recording ? { recording } : {}),
    ...(docker ? { docker } : {}),
  };
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const title = takeOne(addCommand, args.positionals);
  const kind = kindOption(args);
  checkEditAlone(args);
  const edit = flagOption(args, "edit");
  if (edit) requireTerminal(context);
  const description = edit ? undefined : await readDescription(args, context);
  const { product, implied } = await chooseProduct(args, context);
  const hold = flagOption(args, "hold");
  const startAfter = startAfterOption(args, context);
  const recording = flagOption(args, "recording");
  const docker = flagOption(args, "docker");
  const requested: Requested = { hold, startAfter, recording, docker };
  const causeText = stringOption(args, "caused-by");
  const patternText = stringOption(args, "pattern");
  const pattern =
    patternText === undefined ? undefined : parsePattern(patternText);
  // 原因のタスクは、ほかの指定を確かめた後に引く。指定が読めなければ、何も足さない。
  const cause =
    causeText === undefined
      ? undefined
      : await createItemResolver(context.api).resolve(causeText);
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
    ...(cause === undefined ? {} : { causedBy: cause.id }),
    ...(pattern === undefined ? {} : { pattern }),
    ...(startAfter === undefined ? {} : { startAfter }),
    ...switchesToSend(requested),
  };

  const result = await keepingWritten(
    context,
    edit ? written : undefined,
    async () => {
      const sent = await context.api.addWorkItem(input, hold);
      if (sent.kind === "invalid") {
        throw fieldErrorsFailure(toSafe(sent.errors));
      }
      return sent;
    },
  );

  // 足すのは済んでいる。番号と、実際の状態は、読み戻して知る。読めなくても、足したことは伝え、やり直しで二重に足さないようにする。
  const added = await readBack(context, result.id);
  if (added === undefined) {
    if (context.json) {
      printJson(context, { id: result.id });
    } else {
      printSuccess(
        context,
        `「${toOneLine(title)}」(${toSafe(result.id)})を追加しました（${KIND_LABELS[kind]}）。`,
      );
      printScreen(context, result.id);
    }
    warnUnverified(context, result.id, requested);
    return;
  }
  if (!context.json) {
    // 画面に出す状態と種別は、頼んだ値ではなく、サーバーが記録した値にする。
    printSuccess(
      context,
      `${nameOf(added)}を追加しました（${KIND_LABELS[added.kind]}、${STATUS_LABELS[added.status]}）。`,
    );
    printStartAfter(context, added);
    printSwitches(context, added, ["recording", "docker"]);
    // 判断を待つかは、サーバーの答えで決める。選べない種別と、判断を知らない古いサーバーでは、出さない。
    if (added.patternJudgementPending) {
      printDetail(
        context,
        context.style.dim(
          `${FIELD_LABELS.pattern}: 書く文書を、着手の前にファクトリーが選びます（自分で選ぶには: ${COMMAND_NAME} edit ${added.number} --pattern <パターン>）`,
        ),
      );
    }
    if (product !== undefined) {
      if (implied) {
        // 頼んでいないのに選んだことは、結果ではなく、確かめるための知らせなので、標準エラーに書く。
        advise(
          context,
          `プロダクト: ${toOneLine(product.name)}（プロダクトが1つだけなので選びました）`,
        );
      } else {
        printDetail(
          context,
          context.style.dim(`プロダクト: ${toOneLine(product.name)}`),
        );
      }
    }
    printScreen(context, added.id);
  }
  const problem = mismatch(added, requested, context.json);
  if (problem !== undefined) throw problem;
  // `--json` の標準出力は、終了コード 0 のときだけ書く。頼んだとおりに足せなかったときは、書かずに失敗にする。
  if (context.json) {
    // MCP の入口の `add_work_item` と、同じ欄にする。
    printJson(context, {
      id: result.id,
      number: added.number,
      status: added.status,
    });
  }
}

export const addCommand: CommandSpec = {
  name: "add",
  group: "追加・編集",
  summary: "タスクを追加する",
  positionals: [{ name: "タイトル", joined: true }],
  options: {
    ...ITEM_FIELD_OPTIONS,
    "caused-by": CAUSED_BY_OPTION,
    pattern: ADD_PATTERN_OPTION,
    "start-after": START_AFTER_OPTION,
    recording: RECORDING_OPTION,
    docker: {
      type: "boolean",
      description: "初期設定で、Docker を使う設定を書く",
    },
    edit: editOption("エディタ（VISUAL か EDITOR）で説明を書く"),
    hold: {
      type: "boolean",
      description: "保留で追加する。解除するまで始まらない",
    },
    json: JSON_OPTION,
  },
  examples: [
    [
      `${COMMAND_NAME} add ログインのエラーを直す --kind bug`,
      "種別を選んで追加する",
    ],
    [
      `${COMMAND_NAME} add 決済の二重請求を直す --kind bug --caused-by 16`,
      "原因のタスク（不具合だけが持てる）を関連付けて追加する",
    ],
    [
      `${COMMAND_NAME} add 依存を上げる --start-after '12-24 17:00'`,
      "この日時が来るまで始めない（年も書ける: '2027-01-04 09:00'）",
    ],
    [
      `${COMMAND_NAME} add 検索を追加する --pattern implementation`,
      "実装の前に何も書かせない（ファクトリーに選ばせない）",
    ],
    [
      `${COMMAND_NAME} add 検索を追加する --pattern design_first`,
      "実装の前に設計を書かせる",
    ],
    [
      `${COMMAND_NAME} add 検索を追加する --pattern requirements_first`,
      "実装の前に要件を書かせる",
    ],
    [
      `${COMMAND_NAME} add 検索を追加する --pattern requirements_design_first`,
      "実装の前に要件と設計を書かせる",
    ],
    [
      `${COMMAND_NAME} add 在庫の表示を直す --product ストア --hold`,
      "保留で追加する",
    ],
    [
      `${COMMAND_NAME} add 仕様を実装する --description-file spec.md`,
      "説明をファイルから読む",
    ],
    [
      `cat spec.md | ${COMMAND_NAME} add 仕様を実装する --description-file -`,
      "説明を標準入力から読む",
    ],
    [`${COMMAND_NAME} add 仕様を実装する --edit`, "説明をエディタで書く"],
    [
      `${COMMAND_NAME} add -- -fix の挙動を直す`,
      "- で始まるタイトルは -- の後ろに書く",
    ],
  ],
  run,
};
