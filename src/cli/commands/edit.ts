import type { UpdateInput, WorkItemDetail } from "@/cli/client";
import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  CAUSED_BY_OPTION,
  checkEditAlone,
  editDescription,
  editOption,
  fieldErrorsFailure,
  itemNotFound,
  keepingWritten,
  KIND_CHOICES,
  parseKind,
  parsePattern,
  PATTERN_OPTION,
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
import { type Context, println, printSuccess } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { type Safe, toSafe } from "@/cli/lib/safe";
import {
  describeModelines,
  findModelines,
  type Modeline,
} from "@/cli/modeline";
import { createItemResolver, nameOf, resolveProduct } from "@/cli/resolve";
import { COMMAND_NAME } from "@/shared/app-name";
import { FIELD_LABELS } from "@/shared/work-item-labels";

// 同じタスクを、選ぶ指定と、外す指定の両方で書いたときは、使い方の誤りにする。
function exclusive(args: ParsedArgs, choose: string, clear: string): void {
  if (args.values[choose] !== undefined && flagOption(args, clear)) {
    throw usageError(
      `--${choose} と --${clear} はどちらか一方だけ付けてください。`,
    );
  }
}

// 説明が、エディタの設定を書き換える行を持つときの失敗。説明は、別のエージェントが書いたかもしれない。
// 行の中身は載せない。見つけた行の番号と種類だけを伝え、読む手と、置き換える手を示す。
function modelineFailure(number: number, found: readonly Modeline[]) {
  return failure(
    "説明にエディタの設定を書き換える行があるので、エディタでは開きません。",
    [
      `該当: ${describeModelines(found)}`,
      "別のエージェントが書いた説明かもしれません。modeline は開いたエディタの設定を書き換えます。",
      `読むには ${COMMAND_NAME} show ${number}、置き換えるには ${COMMAND_NAME} edit ${number} --description-file <パス> を使ってください。`,
    ].join("\n"),
  );
}

// 変えた後に、サーバーが記録したかを確かめる欄1つ。
type Confirmed = {
  readonly label: string;
  readonly recorded: (updated: Safe<WorkItemDetail>) => boolean;
  /** 記録されないまま着手されると困るか。着手した後は変えられないので、止める手を添える。 */
  readonly needsStop: boolean;
  readonly print: (updated: Safe<WorkItemDetail>) => void;
};

// 送った欄のうち、古いサーバーが知らないかもしれないもの。
// 古いサーバーの応答には、これらの欄がない。待たないことと、切と、同じに扱う。
function confirmedFields(
  context: Context,
  { startAfter, recording }: UpdateInput,
): Confirmed[] {
  return [
    ...(startAfter === undefined
      ? []
      : [
          {
            label: FIELD_LABELS.startAfter,
            recorded: (updated: Safe<WorkItemDetail>) =>
              (updated.startAfter ?? null) === startAfter,
            needsStop: startAfter !== null,
            print: (updated: Safe<WorkItemDetail>) =>
              printStartAfter(context, updated),
          },
        ]),
    ...(recording === undefined
      ? []
      : [
          {
            label: `「${FIELD_LABELS.recording}」`,
            recorded: (updated: Safe<WorkItemDetail>) =>
              (updated.recording ?? false) === recording,
            needsStop: recording,
            print: (updated: Safe<WorkItemDetail>) =>
              printSwitches(context, updated, ["recording"]),
          },
        ]),
  ];
}

const labelsOf = (fields: readonly Confirmed[]): string =>
  fields.map((field) => field.label).join("と");

// 古いサーバーは、知らない `startAfter` と `recording` を黙って捨て、ほかの欄だけを直す。
// 頼んだとおりに記録されたかを、読み戻したタスクで確かめ、記録された値を出す。違っていれば失敗にする。
async function confirmRecorded(
  context: Context,
  id: string,
  input: UpdateInput,
): Promise<void> {
  const fields = confirmedFields(context, input);
  if (fields.length === 0) return;
  const updated = await readBack(context, id);
  if (updated === undefined) {
    context.io.err(
      `タスクを読み戻せなかったので、${labelsOf(fields)}が変わったかは確認していません。${COMMAND_NAME} show で確認してください。\n`,
    );
    return;
  }
  const missed = fields.filter((field) => !field.recorded(updated));
  if (missed.length > 0) {
    throw failure(
      `${labelsOf(missed)}の変更を依頼しましたが、${nameOf(updated)}に記録されませんでした。`,
      [
        ...(missed.some((field) => field.needsStop) ? remedyFor(updated) : []),
        "サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
      ].join("\n"),
    );
  }
  for (const field of fields) field.print(updated);
}

// `--recording` と `--no-recording` を、送る欄にする。どちらもなければ、送らない。
function recordingChange(args: ParsedArgs): Pick<UpdateInput, "recording"> {
  if (flagOption(args, "recording")) return { recording: true };
  return flagOption(args, "no-recording") ? { recording: false } : {};
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(editCommand, args.positionals);
  exclusive(args, "product", "no-product");
  exclusive(args, "repo", "no-repo");
  exclusive(args, "caused-by", "no-caused-by");
  exclusive(args, "pattern", "no-pattern");
  exclusive(args, "start-after", "no-start-after");
  exclusive(args, "recording", "no-recording");
  checkEditAlone(args);
  const edit = flagOption(args, "edit");
  if (edit) requireTerminal(context);
  const description = edit ? undefined : await readDescription(args, context);
  const title = stringOption(args, "title");
  const kindText = stringOption(args, "kind");
  const productText = stringOption(args, "product");
  const repo = stringOption(args, "repo");
  const causeText = stringOption(args, "caused-by");
  const patternText = stringOption(args, "pattern");
  const startAfter = startAfterOption(args, context);

  const input: UpdateInput = {
    ...(title === undefined ? {} : { title }),
    ...(kindText === undefined ? {} : { kind: parseKind(kindText) }),
    ...(description === undefined ? {} : { description }),
    ...(patternText === undefined
      ? {}
      : { pattern: parsePattern(patternText) }),
    ...(repo === undefined ? {} : { repository: repo }),
    ...(flagOption(args, "no-repo") ? { repository: null } : {}),
    ...(flagOption(args, "no-product") ? { productId: null } : {}),
    ...(flagOption(args, "no-caused-by") ? { causedBy: null } : {}),
    ...(flagOption(args, "no-pattern") ? { returnPatternToFactory: true } : {}),
    ...(startAfter === undefined ? {} : { startAfter }),
    ...(flagOption(args, "no-start-after") ? { startAfter: null } : {}),
    ...recordingChange(args),
  };
  if (productText !== undefined) {
    const products = toSafe(await context.api.listProducts());
    input.productId = resolveProduct(products, productText).id;
  }
  if (Object.keys(input).length === 0 && causeText === undefined && !edit) {
    throw usageError(
      "変えるタスクを指定してください。",
      "--title、--kind、--pattern、--no-pattern、--description、--edit、--product、--repo、--caused-by、--start-after などで指定できます。",
    );
  }

  const resolver = createItemResolver(context.api);
  const item = await resolver.resolve(ref);
  if (causeText !== undefined) {
    input.causedBy = (await resolver.resolve(causeText)).id;
  }
  if (edit) {
    const current = await context.api.getWorkItem(item.id);
    if (current === undefined) throw itemNotFound();
    // 説明は、洗わずに、そのままエディタに出す。エディタの中身は、端末ではない。洗うと、CR やゼロ幅の空白が、保存のときに黙って消える。
    // 直さずに閉じたときは、サーバーの説明を変えない。
    const found = findModelines(current.description);
    if (found.length > 0) throw modelineFailure(item.number, found);
    const edited = await editDescription(context, current.description);
    if (!edited.unchanged) input.description = edited.text;
    if (Object.keys(input).length === 0) {
      println(context, "変更はありません。");
      return;
    }
  }
  await keepingWritten(
    context,
    edit ? input.description : undefined,
    async () => {
      const result = await context.api.updateWorkItem(item.id, input);
      if (result.kind === "invalid") {
        throw fieldErrorsFailure(toSafe(result.errors));
      }
      if (result.kind === "not_found") throw itemNotFound();
    },
  );
  printSuccess(
    context,
    `${nameOf({ number: item.number, title: title === undefined ? item.title : toSafe(title) })}を更新しました。`,
  );
  await confirmRecorded(context, item.id, input);
}

export const editCommand: CommandSpec = {
  name: "edit",
  group: "追加・編集",
  summary: "タスクのタイトル、種別、パターン、説明などを直す",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: {
    title: {
      type: "string",
      short: "t",
      value: "タイトル",
      description: "新しいタイトル",
    },
    kind: {
      type: "string",
      short: "k",
      value: "種別",
      description: "feature、bug、chore。初期設定・調査とは変更不可",
      candidates: KIND_CHOICES,
    },
    pattern: PATTERN_OPTION,
    "no-pattern": {
      type: "boolean",
      description: "パターンの選びを外し、ファクトリーに選ばせる",
    },
    description: {
      type: "string",
      short: "d",
      value: "文",
      description: "新しい説明。- で始まる文は = で指定する",
    },
    "description-file": {
      type: "string",
      short: "F",
      value: "パス",
      description: "説明を読むファイル。- なら標準入力から読む",
      candidates: "file",
    },
    product: {
      type: "string",
      short: "p",
      value: "プロダクト",
      description: "属するプロダクト。リポジトリの選びは外れる",
      candidates: "product",
    },
    edit: editOption("エディタで説明を直す（VISUAL か EDITOR）"),
    "no-product": { type: "boolean", description: "プロダクトを未定に戻す" },
    repo: {
      type: "string",
      value: "owner/name",
      description: "使うリポジトリ",
    },
    "no-repo": { type: "boolean", description: "リポジトリの選びを外す" },
    "caused-by": CAUSED_BY_OPTION,
    "no-caused-by": {
      type: "boolean",
      description: "原因のタスクの関連付けを外す",
    },
    "start-after": START_AFTER_OPTION,
    "no-start-after": { type: "boolean", description: "開始日時を消す" },
    recording: RECORDING_OPTION,
    "no-recording": { type: "boolean", description: "録画を残すのをやめる" },
  },
  examples: [
    [`${COMMAND_NAME} edit 16 --title 新しいタイトル`, "タイトルを直す"],
    [`${COMMAND_NAME} edit 16 --edit`, "説明をエディタで直す"],
    [
      `${COMMAND_NAME} edit 16 --pattern design_first`,
      "実装の前に設計を書かせる",
    ],
    [
      `${COMMAND_NAME} edit 16 --pattern requirements_first`,
      "実装の前に要件を書かせる",
    ],
    [
      `${COMMAND_NAME} edit 16 --pattern requirements_design_first`,
      "実装の前に要件と設計を書かせる",
    ],
    [
      `${COMMAND_NAME} edit 16 --pattern implementation`,
      "実装の前に何も書かせない（既定に戻す）",
    ],
    [
      `${COMMAND_NAME} edit 16 --no-pattern`,
      "選んだパターンを外し、ファクトリーに選ばせる",
    ],
    [
      `${COMMAND_NAME} edit 16 --product ストア --repo acme/store-web`,
      "プロダクトとリポジトリを決める",
    ],
    [
      `${COMMAND_NAME} edit 16 --start-after '12-24 17:00'`,
      "この日時が来るまで始めない（年も書ける: '2027-01-04 09:00'）",
    ],
    [
      `${COMMAND_NAME} edit 16 --no-start-after`,
      "開始日時を消し、すぐ始められるようにする",
    ],
    [
      `${COMMAND_NAME} edit 31 --caused-by 16`,
      "不具合 31 の原因をタスク 16 にする",
    ],
    [
      `${COMMAND_NAME} edit 31 --kind feature --no-caused-by`,
      "種別を変えるときに、原因の関連付けを外す",
    ],
  ],
  run,
};
