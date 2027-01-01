import type { ItemAction } from "@/cli/client";
import {
  type CommandSpec,
  type DynamicKind,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
  takePositionals,
} from "@/cli/command";
import { applyAll, type Outcome } from "@/cli/commands/batch";
import { itemNotFound, itemNotFoundText } from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { excerpt } from "@/cli/lib/text";
import {
  createItemResolver,
  isFullId,
  nameOf,
  type ResolvedItem,
  resolveItems,
} from "@/cli/resolve";
import {
  conflictReason,
  conflictText,
  SPLIT_NOT_RETRYABLE_TEXTS,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";
import {
  approvalHintOf,
  GATE_DOCUMENT_TEXTS,
} from "@/shared/gate-document-text";
import { gateOf, unapprovedRequirementsOf } from "@/shared/gate-review";
import {
  PUSH_APPROVAL_HINT,
  PUSH_WAITING_TEXT,
} from "@/shared/run-failure-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

type ActionCopy = {
  readonly summary: string;
  /** タスクの名前の後ろに続ける、成功の文。 */
  readonly done: string;
  /** 成功の後に添える、次の手。できたタスクの番号を受ける。 */
  readonly next?: (numbers: string) => string;
  readonly examples: CommandSpec["examples"];
  /** 補完で出すタスクの候補。省くと、終わっていないタスク。 */
  readonly candidates?: DynamicKind;
};

const COPY = {
  retry: {
    summary: "失敗、入力待ち、中止か、確認待ちの調査をやり直す",
    done: "をやり直します。着手待ちに戻しました。",
    candidates: "retryable-item",
    examples: [
      [`${COMMAND_NAME} retry 16`, "失敗したタスクを最初からやり直す"],
      [`${COMMAND_NAME} retry 16 17`, "いくつかをまとめてやり直す"],
    ],
  },
  hold: {
    summary: "着手待ちのタスクを保留にする",
    done: "を保留にしました。",
    next: (numbers) => `保留を解くには: ${COMMAND_NAME} release ${numbers}`,
    examples: [
      [`${COMMAND_NAME} hold 16`, "着手されないよう保留にする"],
      [`${COMMAND_NAME} hold 3 4 7`, "いくつかをまとめて保留にする"],
    ],
  },
  release: {
    summary: "保留のタスクを着手待ちに戻す",
    done: "の保留を解きました。",
    examples: [[`${COMMAND_NAME} release 16`, "保留を解いて着手待ちに戻す"]],
  },
  pause: {
    summary: "進行中のタスクを一時停止にする",
    done: "を一時停止しました。",
    next: (numbers) => `続けるには: ${COMMAND_NAME} resume ${numbers}`,
    examples: [[`${COMMAND_NAME} pause 16`, "動いているエージェントを止める"]],
  },
  resume: {
    summary: "一時停止のタスクの「再開」を受け付ける",
    done: "の再開を受け付けました。",
    examples: [[`${COMMAND_NAME} resume 16`, "枠が空いたら続きから進む"]],
  },
  cancel: {
    summary: "作業の途中か、失敗したタスクを中止する",
    done: "を中止しました。",
    next: (numbers) => `元に戻すには: ${COMMAND_NAME} uncancel ${numbers}`,
    examples: [
      [`${COMMAND_NAME} cancel 16`, "動いているエージェントを止めて中止する"],
    ],
  },
  uncancel: {
    summary: "中止したタスクを中止の前に戻す",
    done: "の中止を元に戻しました。",
    candidates: "canceled-item",
    examples: [[`${COMMAND_NAME} uncancel 16`, "中止を取り消す"]],
  },
} as const satisfies Record<ItemAction, ActionCopy>;

// 人の承認を待つ止まりを、CLI が言う文と、承認の仕方にしたもの。
type Waiting = { readonly text: string; readonly hint: string };

// 一時停止のタスクが、人の承認を待つ要件か設計の門か、CI のファイルの変更で止まっているとき、その文と承認の仕方を返す。止まりの理由は、実行が持つ。
async function waitingApproval(
  context: Context,
  item: ResolvedItem,
): Promise<Waiting | undefined> {
  if (item.status !== "paused") return undefined;
  const runs = (await context.api.listRuns(item.id)) ?? [];
  const [latest] = runs;
  if (latest === undefined || latest.resumeRequested) return undefined;
  if (latest.pauseReason === "ci_files_changed") {
    return { text: PUSH_WAITING_TEXT, hint: PUSH_APPROVAL_HINT };
  }
  const gate = gateOf(runs);
  return gate === undefined
    ? undefined
    : {
        text: GATE_DOCUMENT_TEXTS[gate.document].waitingText,
        // 設計を書き直した回では、一緒に承認する要件が前の実行にあるので、すべての実行を渡す。
        hint: approvalHintOf(
          gate,
          unapprovedRequirementsOf(runs, gate) !== undefined,
        ),
      };
}

function actionCommand(
  action: ItemAction,
  group: CommandSpec["group"],
): CommandSpec {
  const copy: ActionCopy = COPY[action];
  const spec: CommandSpec = {
    name: action,
    group,
    summary: copy.summary,
    positionals: [
      { name: "タスク", many: true, candidates: copy.candidates ?? "item" },
    ],
    options: {},
    examples: copy.examples,
    async run(args: ParsedArgs, context: Context) {
      const items = await resolveItems(
        createItemResolver(context.api),
        takePositionals(spec, args.positionals),
      );
      // タスクが複数なら、できなかった行の頭にタスクの名前が付く。名前と重なる「このタスクは」は、書かない。
      const named = items.length > 1;
      await applyAll(
        context,
        items,
        async (item): Promise<Outcome> => {
          const label = nameOf(item);
          const result = await context.api.act(action, item.id);
          if (result.kind === "not_found") {
            return { kind: "rejected", label, error: itemNotFound(named) };
          }
          // サブタスクに分けたタスクは、やり直せない。サブタスクをやり直すか、新しいタスクを足すことを伝える。
          if (
            result.kind === "conflict" &&
            result.reason === "split_not_retryable"
          ) {
            return {
              kind: "rejected",
              label,
              error: failure(
                SPLIT_NOT_RETRYABLE_TEXTS.text,
                SPLIT_NOT_RETRYABLE_TEXTS.next,
              ),
            };
          }
          if (result.kind === "conflict") {
            // 承認のない要件か設計の門と、CI のファイルの変更で止めたタスクは、「再開」を受け付けない。承認は画面でするので、それを伝える。
            const waiting =
              action === "resume"
                ? await waitingApproval(context, item)
                : undefined;
            if (waiting !== undefined) {
              return {
                kind: "rejected",
                label,
                error: failure(
                  `${named ? "" : "このタスクは"}${waiting.text}。`,
                  waiting.hint,
                ),
              };
            }
            return {
              kind: "rejected",
              label,
              error: failure(
                named ? conflictReason(action) : conflictText(action),
                `今の状態: ${STATUS_LABELS[item.status]}`,
              ),
            };
          }
          return { kind: "done", line: `${label}${copy.done}` };
        },
        (done) => copy.next?.(done.map((item) => item.number).join(" ")),
      );
    },
  };
  return spec;
}

/** 状態を変えるコマンド。 */
export const actionCommands: readonly CommandSpec[] = [
  actionCommand("hold", "状態を変える"),
  actionCommand("release", "状態を変える"),
  actionCommand("pause", "状態を変える"),
  actionCommand("resume", "状態を変える"),
  actionCommand("cancel", "状態を変える"),
  actionCommand("uncancel", "状態を変える"),
  actionCommand("retry", "状態を変える"),
];

async function runDelete(args: ParsedArgs, context: Context): Promise<void> {
  const items = await resolveItems(
    createItemResolver(context.api),
    takePositionals(deleteCommand, args.positionals),
  );
  await applyAll(
    context,
    items,
    async (item): Promise<Outcome> => {
      const result = await context.api.deleteWorkItem(item.id);
      return result.kind === "ok"
        ? { kind: "done", line: `${nameOf(item)}を削除しました。` }
        : {
            kind: "rejected",
            label: nameOf(item),
            error: itemNotFound(items.length > 1),
          };
    },
    // 削除したタスクは一覧に出ず、番号では指せない。戻すコマンドは、ID を書いて見せる。
    (done) =>
      `30日の間は戻せます: ${COMMAND_NAME} restore ${done.map((item) => item.id).join(" ")}`,
  );
}

export const deleteCommand: CommandSpec = {
  name: "delete",
  group: "状態を変える",
  summary: "タスクを削除する（30日の間は戻せる）",
  positionals: [{ name: "タスク", many: true, candidates: "item" }],
  options: {},
  examples: [
    [`${COMMAND_NAME} delete 16`, "削除する。戻すコマンドが出る"],
    [`${COMMAND_NAME} delete 16 17`, "いくつかをまとめて削除する"],
  ],
  run: runDelete,
};

async function runRestore(args: ParsedArgs, context: Context): Promise<void> {
  const texts = takePositionals(restoreCommand, args.positionals);
  const others = [...new Set(texts.filter((text) => !isFullId(text)))];
  if (others.length > 0) {
    throw usageError(
      `完全な ID ではない指定があります: ${others.map((text) => excerpt(text)).join("、")}`,
      `削除したタスクは完全な ID で指してください。一覧に表示されないので番号では指せません。${COMMAND_NAME} delete が表示した元に戻すコマンドをそのまま使ってください。`,
    );
  }
  // 大文字と小文字だけが違う ID は、同じタスクなので、小文字にそろえてから重複を除く。
  const ids = [...new Set(texts.map((text) => text.toLowerCase()))];
  await applyAll(context, ids, async (id): Promise<Outcome> => {
    const result = await context.api.restoreWorkItem(id);
    if (result.kind !== "ok") {
      return {
        kind: "rejected",
        label: id,
        error: failure(
          itemNotFoundText(ids.length > 1),
          "削除してから30日が過ぎたか、もとから削除していないタスクです。",
        ),
      };
    }
    // 戻したタスクの名前を添える。読めなければ ID のままにする。
    const restored = await context.api.getWorkItem(id);
    return {
      kind: "done",
      line: `${restored === undefined ? id : nameOf(toSafe(restored))}を元に戻しました。`,
    };
  });
}

export const restoreCommand: CommandSpec = {
  name: "restore",
  group: "状態を変える",
  summary: "削除したタスクを戻す",
  positionals: [{ name: "ID", many: true }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} restore 01a24f38-8c4f-7d66-afec-2482b5c9b03c`,
      "削除したタスクをもとの位置に戻す",
    ],
  ],
  run: runRestore,
};

async function runMove(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(moveCommand, args.positionals);
  const after = stringOption(args, "after");
  const top = flagOption(args, "top");
  if ([after !== undefined, top].filter(Boolean).length !== 1) {
    throw usageError(
      "--after <タスク> か --top の、どちらか一方を付けてください。",
    );
  }
  const resolver = createItemResolver(context.api);
  const item = await resolver.resolve(ref);
  const anchor =
    after === undefined ? undefined : await resolver.resolve(after);
  if (anchor !== undefined && anchor.id === item.id) {
    throw usageError("同じタスクの後ろには動かせません。");
  }
  const result = await context.api.moveWorkItem(item.id, anchor?.id ?? null);
  if (result.kind === "not_found") throw itemNotFound();
  if (result.kind === "conflict") {
    throw failure(
      "動かせませんでした。後ろに置くタスクがありません。",
      "一覧を確認してもう一度試してください。",
    );
  }
  printSuccess(
    context,
    anchor === undefined
      ? `${nameOf(item)}を先頭に移しました。`
      : `${nameOf(item)}を ${workItemRef(anchor.number)} の後ろに移しました。`,
  );
}

export const moveCommand: CommandSpec = {
  name: "move",
  group: "追加・編集",
  summary: "並び順を変える（上のタスクから着手される）",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: {
    after: {
      type: "string",
      value: "タスク",
      description: "このタスクのすぐ後ろに置く",
      candidates: "item",
    },
    top: { type: "boolean", description: "先頭に置く" },
  },
  examples: [
    [`${COMMAND_NAME} move 16 --top`, "先頭に置く"],
    [`${COMMAND_NAME} move 16 --after 12`, "AFK-12 のすぐ後ろに置く"],
  ],
  run: runMove,
};
