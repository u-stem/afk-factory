import { dirname, join } from "node:path";

import { z } from "zod";

import { excerpt, toOneLine } from "@/cli/lib/text";
import type { ServiceHost } from "@/cli/service/host";

/**
 * 更新の記録(`update.json`)の形の版。形を変えるときに上げる。
 *
 * 記録は、古い版の `afkctl` が書き、新しい版が読むことがある。
 * 読み手は、知らない版と、知らない段階や結果の値を、「記録がない」とみなす。
 */
export const UPDATE_RECORD_FORMAT = 1;

/**
 * 更新が、いま、どの段階にいるか。進む順に並べる。
 *
 * - `fetch`: `origin` から取得して、更新先を選び、止める前の確かめをしている
 * - `hold`: サーバーに新しい作業の開始を止めてもらい、動いている処理が終わるのを待っている
 * - `stop`: サービスを外している
 * - `swap`: 作業のフォルダを、更新先に進めている
 * - `tools`: `mise install` と `bun install` を動かしている
 * - `start`: サービスを起こしている
 * - `verify`: 新しいサーバーが、更新先の版を名乗るのを待っている
 * - `rollback`: 元の版に戻している
 */
export const UPDATE_PHASES = [
  "fetch",
  "hold",
  "stop",
  "swap",
  "tools",
  "start",
  "verify",
  "rollback",
] as const;

/** 更新の段階。 */
export type UpdatePhase = (typeof UPDATE_PHASES)[number];

/**
 * 更新の終わりの形。
 *
 * - `updated`: 更新した
 * - `current`: すでに最新だった
 * - `refused`: 何も変えずに断った
 * - `rolled-back`: 失敗して、元の版に戻した
 * - `left-stopped`: 失敗して、サービスを止めたままにした
 * - `unconfirmed`: 失敗して、サービスの状態を確かめられない(起動の途中、止められなかったなど)
 */
export const UPDATE_OUTCOMES = [
  "updated",
  "current",
  "refused",
  "rolled-back",
  "left-stopped",
  "unconfirmed",
] as const;

/** 更新の終わりの形。 */
export type UpdateOutcome = (typeof UPDATE_OUTCOMES)[number];

/** 更新が失敗した、終わりの形。利用者に、理由を伝える。 */
export const FAILED_OUTCOMES = [
  "refused",
  "rolled-back",
  "left-stopped",
  "unconfirmed",
] as const satisfies readonly UpdateOutcome[];

const RecordedVersion = z.object({
  tag: z.string().nullable(),
  commit: z.string(),
});

/** 記録の中の版。タグがなければ、タグは null。 */
export type RecordedVersion = z.infer<typeof RecordedVersion>;

const UpdateRecordSchema = z.object({
  format: z.literal(UPDATE_RECORD_FORMAT),
  pid: z.number().int().positive(),
  from: RecordedVersion.nullable(),
  to: RecordedVersion.nullable(),
  phase: z.enum(UPDATE_PHASES),
  outcome: z.enum(UPDATE_OUTCOMES).nullable(),
  message: z.string().nullable(),
  startedAt: z.string(),
  updatedAt: z.string(),
});

/**
 * 更新の記録。
 *
 * `outcome` が null の間は、更新の途中である。
 * 更新が動いているかは、記録ではなく、launchd の job の状態で決める。
 * `pid` は、job の pid と等しいときに、記録が、その job のものだと見分けるだけに使う。
 * pid は、消えた後に別のプロセスが使うことがあるためである。
 */
export type UpdateRecord = z.infer<typeof UpdateRecordSchema>;

/**
 * 記録の、既定のファイル。サービスのデータのフォルダに置く。
 * 書くのは `afkctl update --report`、読むのは `afkctl service status` である。
 *
 * @param dataDir サービスのデータのフォルダ。
 * @returns 記録のファイルの絶対パス。
 */
export function defaultReportPath(dataDir: string): string {
  return join(dataDir, "update.json");
}

// 記録に書く文の長さの上限(桁)。
const MESSAGE_LIMIT = 300;

/**
 * 記録の文字列を読む。
 *
 * @param text 記録のファイルの中身。
 * @returns 記録。JSON でないとき、知らない形のときは undefined。
 */
export function parseUpdateRecord(text: string): UpdateRecord | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = UpdateRecordSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

/**
 * 更新の記録を読む。
 *
 * @param host 環境。
 * @param path 記録のファイルの絶対パス。
 * @returns 記録。ファイルがないとき、読めないとき、知らない形のときは undefined。
 */
export async function readUpdateRecord(
  host: ServiceHost,
  path: string,
): Promise<UpdateRecord | undefined> {
  const text = await host.files.readText(path);
  return text === undefined ? undefined : parseUpdateRecord(text);
}

/** 更新が、自分の経過を書く口。 */
export type UpdateRecorder = {
  /** 段階に入ったことを書く。書けなくても、投げない。 */
  readonly enter: (phase: UpdatePhase) => Promise<void>;
  /** 更新の前と後の版を覚える。次に書くときに、一緒に書く。 */
  readonly versions: (from: RecordedVersion, to: RecordedVersion) => void;
  /** 終わりの形を書く。2回目以降は、書かない。書けなくても、投げない。 */
  readonly finish: (outcome: UpdateOutcome, message: string) => Promise<void>;
  /** サービスを外す段階に入ったか。入っていれば、失敗しても、何も変えていないとは言えない。 */
  readonly touched: () => boolean;
};

/** 何も書かない口。経過を記録しない更新が使う。 */
export const NO_RECORDER: UpdateRecorder = {
  enter: async () => {},
  versions: () => {},
  finish: async () => {},
  touched: () => false,
};

/**
 * 更新の経過を、1つのファイルに書き続ける口を作る。
 *
 * 書くのは、同じフォルダの一時ファイルから置き換える(`writeText`)ので、読み手は、書きかけを見ない。
 * 書けなくても、更新は止めない。書けなかったことは、1回だけ `note` で伝える(更新のログに残る)。
 *
 * @param host 環境。時刻と pid と、ファイルの入出力を持つ。
 * @param path 記録のファイルの絶対パス。
 * @param note 書けなかったことを伝える先。
 * @returns 経過を書く口。
 */
export function createRecorder(
  host: ServiceHost,
  path: string,
  note: (text: string) => void,
): UpdateRecorder {
  const startedAt = new Date(host.now()).toISOString();
  let phase: UpdatePhase = "fetch";
  let versions: { from: RecordedVersion; to: RecordedVersion } | undefined;
  let finished: { outcome: UpdateOutcome; message: string } | undefined;
  let told = false;
  let folderMade = false;

  async function write(): Promise<void> {
    const record: UpdateRecord = {
      format: UPDATE_RECORD_FORMAT,
      pid: host.pid,
      from: versions?.from ?? null,
      to: versions?.to ?? null,
      phase,
      outcome: finished?.outcome ?? null,
      message: finished?.message ?? null,
      startedAt,
      updatedAt: new Date(host.now()).toISOString(),
    };
    try {
      if (!folderMade) {
        await host.files.makeDir(dirname(path), 0o700);
        folderMade = true;
      }
      await host.files.writeText(path, `${JSON.stringify(record)}\n`, 0o600);
    } catch (error) {
      if (told) return;
      told = true;
      note(
        `更新の記録を書けませんでした: ${toOneLine(path)}（${toOneLine(String(error))}）`,
      );
    }
  }

  return {
    enter: async (next) => {
      phase = next;
      await write();
    },
    versions: (from, to) => {
      versions = { from, to };
    },
    finish: async (outcome, message) => {
      if (finished !== undefined) return;
      finished = { outcome, message: excerpt(message, MESSAGE_LIMIT) };
      await write();
    },
    touched: () =>
      UPDATE_PHASES.indexOf(phase) >= UPDATE_PHASES.indexOf("stop"),
  };
}
