/**
 * 見本の DB に書くための、共通の道具。
 *
 * 見本は、パイプラインを流さずに、サーバーの保存先(リポジトリとストア)へ直に行を書いて作る。
 * タスクは、サーバーが通る状態の移り変わり(`setStatus` と `finish`)を通して動かすので、
 * 状態の履歴は、サーバーが書くものと同じ形になる。
 */

import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { RunChanges } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { agentLogPath, workTreePath } from "@/server/application/run-paths";
import type { FlowPattern, PatternChooser } from "@/server/domain/flow-pattern";
import type { PostMergeCi } from "@/server/domain/post-merge";
import {
  type RunPhase,
  type RunResult,
  workTreeOwnerId,
} from "@/server/domain/run";
import {
  keepsRecording,
  type NewWorkItem,
  type WorkItemKind,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const MINUTE_MS = 60 * 1000;

/**
 * 名前から、決まった UUID(版5の形)を作る。
 *
 * サーバーの API は、ID を UUID に限る。見本の ID は、作り直しても同じ値にして、起こし直した後も、開いていた URL が使えるようにする。
 *
 * @param kind ID の種類(`item`、`run`、`product` など)。
 * @param key 見本の中での名前。
 * @returns 小文字の UUID。
 */
export function stableId(kind: string, key: string): string {
  const bytes = new Bun.CryptoHasher("sha1")
    .update(`afk-factory-showcase:${kind}:${key}`)
    .digest();
  // 版(上位4ビット)を5に、変種(上位2ビット)を10にする。
  const version = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  const variant = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes.slice(0, 16), (byte, index) => {
    const value = index === 6 ? version : index === 8 ? variant : byte;
    return value.toString(16).padStart(2, "0");
  }).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** タスクを足すときの値。 */
export type ItemSpec = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description?: string;
  /** 付けるプロダクトの鍵(`ShowcaseIds.products` の鍵)。省くと未定。 */
  readonly product?: string;
  /** 選ぶリポジトリの `owner/name`。省くと選ばない。 */
  readonly repository?: string;
  readonly source?: WorkItemSource;
  readonly pattern?: FlowPattern | null;
  /** パターンを選んだもの。省くと、誰も選んでいない。 */
  readonly patternChosenBy?: PatternChooser | null;
  /** ファクトリーがパターンを選んだ理由。 */
  readonly patternReason?: string | null;
  /** ファクトリーが、パターンの判断を試みた印を持つか。 */
  readonly patternJudged?: boolean;
  /** 不具合のタスクが、原因として結ぶタスクの鍵。 */
  readonly causedBy?: string;
  /** 登録したのは、今から何分前か。 */
  readonly createdAgoMinutes: number;
  /** 開始日時は、今から何分後か。省くと、付けない。 */
  readonly startsInMinutes?: number;
  /** 「録画を残す」の入切。省くと切。タスクの実行にも写す。 */
  readonly recording?: boolean;
};

/** 実行を足すときの値。時刻は、今から遡る分で書く。 */
export type RunSpec = {
  readonly repository: string;
  /** 省くと、`showcase/<タスクの鍵>` にする。 */
  readonly branch?: string;
  readonly attempt?: number;
  readonly startedAgoMinutes: number;
  /** 動いた時間(分)。終わった時刻と、動いた時間(`activeMs`)に使う。省くと終わった時刻を書かない。 */
  readonly durationMinutes?: number;
  readonly result: RunResult;
  readonly phase?: RunPhase;
  readonly costUsd?: number;
  /** 実行の `RunChanges` のうち、上の値以外。 */
  readonly changes?: RunChanges;
  readonly pattern?: FlowPattern | null;
};

/** 見本に足したものの ID。鍵は、見本の中でだけ使う名前。 */
export type ShowcaseIds = {
  readonly products: Record<string, string>;
  readonly items: Record<string, string>;
  readonly runs: Record<string, string>;
};

/** 見本を書くための接続と道具。 */
export type ShowcaseContext = {
  readonly db: AppDatabase;
  readonly now: Date;
  /** 実行の出力(`agent.jsonl`)を置くフォルダ。 */
  readonly runsDir: string;
  readonly ids: ShowcaseIds;
  readonly items: ReturnType<typeof createSqliteWorkItemRepository>;
  readonly runs: ReturnType<typeof createSqliteRunRepository>;
  readonly products: ReturnType<typeof createSqliteProductRepository>;
  /** 今から `minutes` 分前の時刻。 */
  readonly ago: (minutes: number) => Date;
  /** タスクを着手待ちで足し、鍵に結ぶ。 */
  readonly addItem: (key: string, spec: ItemSpec) => string;
  /** タスクの足す値を作る。保存先が違う入口(GitHub の Issue など)が、足すときに使う。 */
  readonly newItem: (key: string, spec: ItemSpec) => NewWorkItem;
  /** 保存先が違う入口で足したタスクを、鍵に結ぶ。 */
  readonly register: (key: string, id: string) => void;
  /** タスクの実行を足し、鍵に結ぶ。`runKey` は、見本の中で一意にする。 */
  readonly addRun: (itemKey: string, runKey: string, spec: RunSpec) => string;
  /** タスクの状態を移す。終わった状態(完了と中止)へは `finish` で移す。 */
  readonly move: (
    itemKey: string,
    from: WorkItemStatus,
    to: WorkItemStatus,
    change: Omit<StatusChange, "at" | "actor" | "runId"> & {
      readonly agoMinutes: number;
      readonly actor?: StatusChange["actor"];
      readonly runKey?: string;
    },
  ) => void;
  /** タスクの ID を引く。足していなければ投げる。 */
  readonly itemId: (key: string) => string;
  /** 実行の ID を引く。足していなければ投げる。 */
  readonly runId: (key: string) => string;
  /** プロダクトの ID を引く。足していなければ投げる。 */
  readonly productId: (key: string) => string;
  /** マージのコミットの CI の結果を書く。書けなければ投げる。 */
  readonly recordPostMergeCi: (
    runKey: string,
    result: PostMergeCi,
    agoMinutes: number,
  ) => void;
  /** 実行の出力を書く。`linesOf` は、実行の作業のフォルダの絶対パスを受け取り、書く順の行を返す。 */
  readonly writeRunLog: (
    runKey: string,
    linesOf: (folder: string) => readonly unknown[],
  ) => Promise<void>;
};

/**
 * 見本を書くための道具を作る。
 *
 * @param input `db` は、開いた見本の DB。`now` は、見本の基準の時刻。`runsDir` は、実行の出力を置くフォルダ。
 * @returns 見本を書くための接続と道具。
 */
export function createContext(input: {
  readonly db: AppDatabase;
  readonly now: Date;
  readonly runsDir: string;
}): ShowcaseContext {
  const { db, now, runsDir } = input;
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const products = createSqliteProductRepository(db, {
    clock: { now: () => now },
    entry: "factory",
  });
  const ids: ShowcaseIds = { products: {}, items: {}, runs: {} };
  const ago = (minutes: number) =>
    new Date(now.getTime() - minutes * MINUTE_MS);
  const itemId = (key: string) => {
    const id = ids.items[key];
    if (id === undefined) throw new Error(`No showcase item: ${key}`);
    return id;
  };
  const runId = (key: string) => {
    const id = ids.runs[key];
    if (id === undefined) throw new Error(`No showcase run: ${key}`);
    return id;
  };
  const newItem = (key: string, spec: ItemSpec): NewWorkItem => {
    if (ids.items[key] !== undefined) {
      throw new Error(`Duplicate showcase item: ${key}`);
    }
    const productId =
      spec.product === undefined ? null : ids.products[spec.product];
    if (productId === undefined) {
      throw new Error(`No showcase product: ${spec.product}`);
    }
    const createdAt = ago(spec.createdAgoMinutes);
    return {
      id: stableId("item", key),
      title: spec.title,
      kind: spec.kind,
      description: spec.description ?? "",
      productId,
      repository: spec.repository ?? null,
      source: spec.source ?? "ui",
      status: "todo",
      causedBy: spec.causedBy === undefined ? null : itemId(spec.causedBy),
      pattern: spec.pattern ?? null,
      patternChosenBy: spec.patternChosenBy ?? null,
      patternReason: spec.patternReason ?? null,
      patternJudgedAt: spec.patternJudged === true ? createdAt : null,
      startAfter:
        spec.startsInMinutes === undefined ? null : ago(-spec.startsInMinutes),
      recording: spec.recording ?? false,
      createdAt,
      updatedAt: createdAt,
    };
  };

  return {
    db,
    now,
    runsDir,
    ids,
    items,
    runs,
    products,
    ago,
    itemId,
    runId,
    productId(key) {
      const id = ids.products[key];
      if (id === undefined) throw new Error(`No showcase product: ${key}`);
      return id;
    },
    recordPostMergeCi(runKey, result, agoMinutes) {
      const written = createSqlitePostMergeWatchStore(db).recordCi(
        runId(runKey),
        result,
        ago(agoMinutes),
      );
      if (!written) throw new Error(`Could not record the CI of ${runKey}`);
    },
    newItem,
    register(key, id) {
      ids.items[key] = id;
    },
    addItem(key, spec) {
      const item = newItem(key, spec);
      items.add(item);
      ids.items[key] = item.id;
      return item.id;
    },
    addRun(itemKey, runKey, spec) {
      if (ids.runs[runKey] !== undefined) {
        throw new Error(`Duplicate showcase run: ${runKey}`);
      }
      const id = stableId("run", runKey);
      const startedAt = ago(spec.startedAgoMinutes);
      runs.add({
        id,
        workItemId: itemId(itemKey),
        attempt: spec.attempt ?? 1,
        repository: spec.repository,
        branch: spec.branch ?? `showcase/${itemKey}`,
        startedAt,
        extensionRepository: null,
        extensionSha: null,
        pattern: spec.pattern ?? null,
        recording: keepsRecording(items.findById(itemId(itemKey)) ?? {}),
      });
      const durationMs =
        spec.durationMinutes === undefined
          ? undefined
          : spec.durationMinutes * MINUTE_MS;
      runs.update(id, {
        result: spec.result,
        phase: spec.phase ?? "publishing",
        costUsd: spec.costUsd ?? 0,
        ...(durationMs === undefined
          ? {}
          : {
              activeMs: durationMs,
              finishedAt: new Date(startedAt.getTime() + durationMs),
            }),
        ...spec.changes,
      });
      ids.runs[runKey] = id;
      return id;
    },
    move(itemKey, from, to, change) {
      const { agoMinutes, actor, runKey, ...rest } = change;
      const id = itemId(itemKey);
      const full: StatusChange = {
        ...rest,
        at: ago(agoMinutes),
        actor: actor ?? "factory",
        runId: runKey === undefined ? null : runId(runKey),
      };
      const moved =
        to === "done" || to === "canceled"
          ? items.finish(id, from, to, full)
          : items.setStatus(id, from, to, full);
      if (!moved) {
        throw new Error(`Could not move ${itemKey}: ${from} to ${to}`);
      }
    },
    async writeRunLog(runKey, linesOf) {
      const id = runId(runKey);
      const run = runs.findById(id);
      if (run === undefined) throw new Error(`No run of ${runKey}`);
      await mkdir(join(runsDir, id), { recursive: true });
      // 本物のエージェントは、リンクを解いたパスを見る。一時フォルダは、macOS ではリンクの先にある。
      const lines = linesOf(
        workTreePath({ runs: realpathSync(runsDir) }, workTreeOwnerId(run)),
      );
      await Bun.write(
        agentLogPath({ runs: runsDir }, id),
        `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      );
    },
  };
}
