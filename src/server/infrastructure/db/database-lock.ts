/**
 * 1つの DB を、1つのサーバーだけが使うようにする鍵。
 *
 * 鍵は、DB の隣の専用の SQLite のファイル(`<DB>.lock`)に掛ける排他ロックである。
 * SQLite のロックは OS のファイルロックなので、プロセスがどう終わっても(SIGKILL でも)OS が外す。
 * 一時停止(SIGSTOP、Ctrl-Z)したプロセスは、持ち続ける。
 * 古い鍵を片づける処理も、pid のファイルを鍵にすることもない。
 *
 * 持ち主の名前(`<DB>.lock.json`)は、2つ目のサーバーが断る文に載せるための、情報だけである。
 * 鍵ではない。死んだ持ち主の残りがあっても、起動は止まらず、次の持ち主が上書きする。
 *
 * DB 自身に鍵を掛けないのは、`bun:sqlite` の DB は WAL で開き、道具(`bun preview` の見本づくりなど)が
 * 同じ DB を別の接続で開くことがあるため。専用のファイルなら、DB の読み書きと干渉しない。
 *
 * CLI は、サーバーの内側を import できないので、`src/cli/service/data-lock.ts` に読み取りの写しを持つ。
 * 食い違いは、`src/cli/service/data-lock.medium.test.ts` が見つける。
 *
 * 不変条件: このプロセスの中で、`<DB>.lock` を開くのは、SQLite の接続だけである。
 * `node:fs` の `openSync` など、記述子を開く関数に、鍵のファイルの場所を渡してはならない。
 * 渡してよいのは、記述子を開かない `chmodSync` だけである。
 * 観察した動き(原因は確かめていない。このコードは、どちらにも頼らない)。
 * - Linux(CI): 生の記述子を開いて閉じると、同じプロセスが持つ鍵が外れた。
 *   POSIX の助言ロックは、同じプロセスのどの記述子を閉じても、そのファイルのロックがすべて外れる決まりである。
 *   SQLite の接続を開いて閉じても、外れなかった。
 * - macOS(Bun 1.5.0 の SQLite 3.54.0、APFS): 生の記述子を開いて閉じても、鍵は残った。
 *   理由は、確かめていない。手元で起きないことは、守らなくてよい理由にならない。
 * `database-lock.medium.test.ts` が、プラットフォームごとの観察をそのまま確かめ、
 * モジュールの中身に、記述子を開く関数がないことを見る。
 * 鍵のファイルは、SQLite が作る。権限は、作った直後に `chmodSync` で 0600 にする。
 * ファイルは1ページ分の中身だけで、秘密を含まない。その間に読まれても困らない。
 */

import { Database } from "bun:sqlite";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { z } from "zod";

import { APP_NAME } from "@/server/domain/app-name";

const IN_MEMORY = ":memory:";

/**
 * 別のサーバーが DB を使っているために、起動を断ったときの終了コード。
 *
 * 一般の失敗(1)と見分けるための、使っていない値である。`sysexits.h` の `EX_TEMPFAIL`(75)で、
 * 「少し待って、やり直せる失敗」を表す。`afktory service status` が、サービスの最後の終了コードから、
 * 「ほかのサーバーがデータを使っている」と伝えるのに使う。
 */
export const DATA_LOCKED_EXIT_CODE = 75;

/**
 * DB の隣の鍵のファイルの場所。
 *
 * @param databasePath 鍵の名前に使う、たどった先の DB の場所(`TakeResult` の `lock.databasePath`)。
 */
export function lockPathOf(databasePath: string): string {
  return `${databasePath}.lock`;
}

/**
 * 鍵の持ち主を書くファイルの場所。
 *
 * @param databasePath 鍵の名前に使う、たどった先の DB の場所(`TakeResult` の `lock.databasePath`)。
 */
export function holderPathOf(databasePath: string): string {
  return `${lockPathOf(databasePath)}.json`;
}

// 持ち主が書く情報。鍵ではなく、断る文のための情報である。読めないものは、持ち主が分からないものとして扱う。
const holderSchema = z.object({
  pid: z.number().int().positive(),
  // 開始の時刻。ISO の文字列。
  startedAt: z.iso.datetime(),
  // 待ち受けているポート。まだ決まっていなければ null。
  port: z.number().int().min(0).max(65535).nullable(),
  // 動かしているチェックアウトの絶対パス。
  checkout: z.string(),
  // 動かしている版のタグとコミット。分からなければ null。
  tag: z.string().nullable(),
  commit: z.string().nullable(),
});

/** 鍵の持ち主が書く情報。 */
export type LockHolder = z.infer<typeof holderSchema>;

/**
 * 持ち主のファイルの中身を読む。
 *
 * @param text ファイルの中身。
 * @returns 読めた持ち主。JSON でない、形が違うときは undefined。
 */
export function parseHolder(text: string): LockHolder | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = holderSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

// 端末の制御に使える文字を、見えない形にする。持ち主のファイルは、ほかのプロセスも書ける。
function printable(text: string): string {
  // oxlint-disable-next-line no-control-regex -- 制御文字を除くための、意図した範囲である
  return text.replaceAll(/[\u0000-\u001f\u007f-\u009f]/g, "?");
}

/**
 * 起動を断る文を作る。
 *
 * @param databasePath 使われていた DB の場所。
 * @param holder 持ち主の情報。分からなければ undefined。
 * @param consequence 断った結果を言う、英語の1文。例: `This server did not start.`
 * @returns 標準エラーに書く、1行の英語の文。
 */
export function heldMessage(
  databasePath: string,
  holder: LockHolder | undefined,
  consequence: string,
): string {
  const subject = `Another server already holds the database ${printable(databasePath)}`;
  const closing = `Stop it first. ${consequence}`;
  if (holder === undefined) {
    return `${subject} (the holder is unknown). ${closing}`;
  }
  const details = [
    `pid ${holder.pid}`,
    ...(holder.port === null ? [] : [`port ${holder.port}`]),
    `checkout ${printable(holder.checkout)}`,
    `started ${printable(holder.startedAt)}`,
  ];
  return `${subject} (${details.join(", ")}). ${closing}`;
}

// 鍵の名前に使う、DB の場所。親のフォルダの実体と、DB 自身のリンクをたどった先を返す。
// 同じ DB を別の綴り(シンボリックリンク、`/tmp` と `/private/tmp`)で指しても、同じ鍵になるようにするため。
// 親のフォルダは、呼び出し側が先に作る。
export function canonicalDatabasePath(databasePath: string): string {
  try {
    return realpathSync(databasePath);
  } catch {
    // DB がまだない。親だけをたどる。
    return join(realpathSync(dirname(databasePath)), basename(databasePath));
  }
}

/**
 * 鍵を取る DB の場所を決める。DB のフォルダがなければ作り、実体をたどった場所を返す。
 *
 * フォルダを先に作るのは、作る前と後で、たどった先が変わらないようにするため。
 *
 * @param databasePath `resolveDatabasePath` が決めた DB の場所。`:memory:` は渡さない。
 * @returns 実体をたどった、DB の場所。
 */
export function lockTargetOf(databasePath: string): string {
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  return canonicalDatabasePath(databasePath);
}

// 鍵のファイルの `user_version`。0 のときだけ、1 を書く。
// 空のファイルに1ページ分の中身を持たせるためで、1 より大きい値は、後の版が意味を持たせたかもしれないので、そのままにする。
const versionRow = z.object({ user_version: z.number().int() });

function isBusy(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "SQLITE_BUSY"
  );
}

/** 取った鍵。プロセスが終わるまで持つので、閉じる操作は持たない。 */
export type DatabaseLock = {
  /** 実体をたどった、DB の場所。 */
  readonly databasePath: string;
  /**
   * 鍵を持つ接続。
   * 参照を残し続ける。ガベージコレクションが接続を閉じると、鍵が外れる(Bun 1.5.0 で確かめた)。
   */
  readonly connection: Database;
  /** 持ち主として、最後に書いた情報。後片づけで、自分のものかを確かめるのに使う。 */
  holder: LockHolder | undefined;
};

/** `takeDatabaseLock` の結果。 */
export type TakeResult =
  | { readonly kind: "acquired"; readonly lock: DatabaseLock }
  | { readonly kind: "held"; readonly holder: LockHolder | undefined };

/**
 * 持ち主の情報を読む。
 *
 * @param databasePath 鍵の名前に使う、たどった先の DB の場所(`TakeResult` の `lock.databasePath`)。
 * @returns 持ち主。ファイルがない、読めない、形が違うときは undefined。
 */
export function readHolder(databasePath: string): LockHolder | undefined {
  try {
    return parseHolder(readFileSync(holderPathOf(databasePath), "utf8"));
  } catch {
    return undefined;
  }
}

/** 鍵のファイルを、使えないことを表す。開けない、データベースでない、権限がない、など。 */
export class LockFileUnusableError extends Error {
  override name = "LockFileUnusableError";

  constructor(lockPath: string, options: { cause: unknown }) {
    super(
      `The lock file cannot be used: ${printable(lockPath)}. If no server is running, delete it and ${printable(`${lockPath}.json`)}.`,
      options,
    );
  }
}

/** `takeDatabaseLock` のオプション。テストが差し替える。 */
export type TakeOptions = {
  /** 「使用中」のときに、取り直す回数の上限(最初の1回を含む)。 */
  readonly attempts?: number;
  /** 取り直す前に、待つ。引数はミリ秒。 */
  readonly pause?: (ms: number) => void;
  /** 0 以上 1 未満の乱数。待つ長さを散らすのに使う。 */
  readonly random?: () => number;
};

const DEFAULT_ATTEMPTS = 6;
const PAUSE_MIN_MS = 30;
const PAUSE_SPAN_MS = 70;

// 1回、取ってみる。取れたら接続を、「使用中」なら undefined を返す。
function tryOnce(lockPath: string): Database | undefined {
  // ファイルは、ここで SQLite が作る。記述子を開く関数は、使わない(モジュールの不変条件)。
  const connection = new Database(lockPath);
  try {
    // umask 次第の権限で作られるので、すぐに 0600 にする。`chmodSync` は、記述子を開かない。
    chmodSync(lockPath, 0o600);
    // 待たない。待つと、2つ目のサーバーが、持ち主の終わりを黙って待つ。取り直しは、呼び出し側が数えて行う。
    connection.run("PRAGMA busy_timeout = 0");
    // 空のファイルでは、排他ロックが残らないので、1ページ分の中身を書く。ロックの前に書く(ジャーナルが残らない)。
    const version = versionRow.safeParse(
      connection.query("PRAGMA user_version").get(),
    );
    if (version.success && version.data.user_version === 0) {
      connection.run("PRAGMA user_version = 1");
    }
    connection.run("PRAGMA locking_mode = EXCLUSIVE");
    connection.run("BEGIN EXCLUSIVE");
    // 排他モードでは、取ったロックは、トランザクションを終えても外れない。
    connection.run("COMMIT");
    return connection;
  } catch (error) {
    connection.close();
    if (isBusy(error)) return undefined;
    throw error;
  }
}

/**
 * 持ち主の pid が、生きているか。生きていないものは、持ち主として示さない。
 * 権限がなくて信号を送れないとき(EPERM)は、生きているものとする。
 *
 * @param pid 持ち主の pid。
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      error instanceof Error &&
      "code" in error &&
      error.code === "ESRCH"
    );
  }
}

/**
 * 持ち主の情報を読み、その pid が生きているときだけ返す。
 * 死んだプロセスの残りは、持ち主として示さない。鍵は、ほかの誰かが持っている(新しい持ち主が書く前など)。
 *
 * @param databasePath 鍵の名前に使う、たどった先の DB の場所。
 * @param alive pid が生きているかを調べる関数。テストが差し替える。
 */
export function readLiveHolder(
  databasePath: string,
  alive: (pid: number) => boolean = isProcessAlive,
): LockHolder | undefined {
  const holder = readHolder(databasePath);
  return holder !== undefined && alive(holder.pid) ? holder : undefined;
}

/**
 * DB の鍵を、取る。
 *
 * 取れたら、プロセスが終わるまで持ち続ける。取れなければ(ほかのプロセスが持っているとき)、持ち主を返す。
 * 「使用中」は、数回(既定で6回)、30ミリ秒から100ミリ秒の乱数の間を空けて、取り直してから、報告する。
 * 同時に取りにきた2つが、互いの一瞬の共有ロックで、どちらも断られないようにするためである。
 * 本当に持たれているときの待ちは、1秒に満たない。
 * 鍵のファイルは、SQLite が作り、すぐ 0600 にする。ジャーナルや WAL は作らない(取るために書くのは、最初の1回の `user_version` だけ)。
 *
 * @param databasePath `acquireDatabaseLock` が決めた、たどった先の DB の場所。
 * @param options 取り直しの回数と待ち方。テストが差し替える。
 * @throws {LockFileUnusableError} 鍵のファイルを開けないとき、データベースでないとき、SQLite が「使用中」以外で失敗したとき。
 */
export function takeDatabaseLock(
  databasePath: string,
  options: TakeOptions = {},
): TakeResult {
  const { attempts = DEFAULT_ATTEMPTS, random = Math.random } = options;
  const pause = options.pause ?? ((ms: number) => Bun.sleepSync(ms));
  const lockPath = lockPathOf(databasePath);
  try {
    for (let attempt = 1; ; attempt += 1) {
      const connection = tryOnce(lockPath);
      if (connection !== undefined) {
        return {
          kind: "acquired",
          lock: { databasePath, connection, holder: undefined },
        };
      }
      if (attempt >= attempts) break;
      pause(PAUSE_MIN_MS + Math.floor(random() * PAUSE_SPAN_MS));
    }
  } catch (error) {
    throw new LockFileUnusableError(lockPath, { cause: error });
  }
  return { kind: "held", holder: readLiveHolder(databasePath) };
}

/**
 * 持ち主の情報を、書く。同じフォルダの一時ファイルに書いてから置き換えるので、途中の姿は読まれない。
 * 前の持ち主の残りは、上書きする。権限は 0600 にする。
 *
 * @param lock 取った鍵。
 * @param holder 書く情報。
 */
export function writeHolder(lock: DatabaseLock, holder: LockHolder): void {
  const path = holderPathOf(lock.databasePath);
  const temporary = `${path}.${holder.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(holder)}\n`, { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  } catch (error) {
    // 置き換えに失敗しても、一時ファイルを残さない。前の回の残りがあっても、上書きするので困らない。
    rmSync(temporary, { force: true });
    throw error;
  }
  lock.holder = holder;
}

/**
 * 持ち主の情報を書く。書けなくても、投げない。持ち主の情報は、断る文のための情報だけで、起動を止めてはならない。
 *
 * @param lock 取った鍵。
 * @param holder 書く情報。
 * @param warn 書けなかったときに、1行の英語の警告を渡す関数。
 */
export function writeHolderOrWarn(
  lock: DatabaseLock,
  holder: LockHolder,
  warn: (message: string) => void,
): void {
  try {
    writeHolder(lock, holder);
  } catch (error) {
    warn(
      `Could not write the holder file ${printable(holderPathOf(lock.databasePath))}: ${printable(String(error))}. The server goes on.`,
    );
  }
}

/**
 * 持ち主の情報が自分のものなら、消す。ほかの持ち主のものは、消さない。
 * 終わる前の後片づけである。失敗しても、終わりを妨げない。
 *
 * @param lock 取った鍵。
 */
export function removeOwnHolder(lock: DatabaseLock): void {
  const written = lock.holder;
  if (written === undefined) return;
  const current = readHolder(lock.databasePath);
  if (
    current === undefined ||
    current.pid !== written.pid ||
    current.startedAt !== written.startedAt
  ) {
    return;
  }
  try {
    rmSync(holderPathOf(lock.databasePath), { force: true });
  } catch {
    // 後片づけなので、続ける。残っても、次の持ち主が上書きする。
  }
}

// `bun --hot` が `main.ts` を評価し直しても残る、取った鍵を置く場所。
const LOCK_SLOT = Symbol.for(`${APP_NAME}.database-lock`);

/** 評価し直しの間に、DB の場所が変わったことを表す。 */
export class DatabasePathChangedError extends Error {
  override name = "DatabasePathChangedError";
}

// 評価し直しは、モジュールの組み立て直しなので、`instanceof` は使えない。形で確かめる。
function isDatabaseLock(value: unknown): value is DatabaseLock {
  return (
    typeof value === "object" &&
    value !== null &&
    "databasePath" in value &&
    typeof value.databasePath === "string" &&
    "connection" in value &&
    value.connection instanceof Database
  );
}

/** `acquireDatabaseLock` の結果。`in-memory` は、鍵を取らなかったことを表す。 */
export type AcquireResult = TakeResult | { readonly kind: "in-memory" };

/**
 * このプロセスの DB の鍵を、取る。プロセスで1度だけ取り、評価し直しでは、同じ鍵を使い回す。
 *
 * 外して取り直さない。間に、ほかのプロセスが入るため。
 * `:memory:` の DB は、鍵を取らない。
 *
 * @param host 鍵を置く、評価し直しの間も残るオブジェクト(`globalThis`)。
 * @param databasePath `resolveDatabasePath` が決めた DB の場所。
 * @param options 取り直しの回数と待ち方。テストが差し替える。
 * @throws {DatabasePathChangedError} 評価し直しの間に、DB の場所が変わったとき。
 * @throws {LockFileUnusableError} 鍵のファイルを使えないとき。DB のフォルダを作れないときも含む。
 */
export function acquireDatabaseLock(
  host: object,
  databasePath: string,
  options: TakeOptions = {},
): AcquireResult {
  if (databasePath === IN_MEMORY) return { kind: "in-memory" };
  const stored: unknown = Reflect.get(host, LOCK_SLOT);
  // フォルダを作れないとき、たどれないとき(親がフォルダでない、権限がない)も、鍵のファイルを使えないものとして伝える。
  let target: string;
  try {
    target = lockTargetOf(databasePath);
  } catch (error) {
    throw new LockFileUnusableError(lockPathOf(databasePath), { cause: error });
  }
  if (isDatabaseLock(stored)) {
    if (stored.databasePath !== target) {
      throw new DatabasePathChangedError(
        `The database path changed from ${stored.databasePath} to ${databasePath} while the server was running. Restart the server.`,
      );
    }
    return { kind: "acquired", lock: stored };
  }
  const taken = takeDatabaseLock(target, options);
  if (taken.kind === "acquired") Reflect.set(host, LOCK_SLOT, taken.lock);
  return taken;
}

/**
 * 取っている鍵があれば、自分の持ち主の情報を消す。終わる合図を受けたときに呼ぶ。
 *
 * @param host `acquireDatabaseLock` に渡したオブジェクト。
 */
export function removeOwnHolderOf(host: object): void {
  const stored: unknown = Reflect.get(host, LOCK_SLOT);
  if (isDatabaseLock(stored)) removeOwnHolder(stored);
}
