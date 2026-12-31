// 重い実行の順番待ちの本体。同じ置き場を指す実行は、同時に1つだけ進む。
// 仕組みと理由は docs/development/testing.md の「重い実行の順番待ち」にある。
//
// 置き場(`dir`)の中身は、次の2つだけである。
// - `lock`: 実行中の持ち主が、flock の排他の鍵を持つファイル。中身は持ち主の記録。
// - `tickets/`: 待つ側が1つずつ持つ札。札のファイル名の並びが、着いた順になる。
// テスト全体の列の置き場には、ほかの列の置き場(`check/`)も入る。
//
// 鍵も札も、開いたファイルへの flock で持つ。持つプロセスが死ぬと OS が外すので、
// 死んだ持ち主や死んだ待ち手を、pid で調べずに見分けられる。
// 取る資格があるのは、生きた札の先頭だけである。後ろの札は、鍵を取りに行かない。
//
// 置き場には、ファクトリーの囲いの中で動くコードも書ける。リンクは、どれもたどらない。
// たどると、囲いの外の実行が、リンクの先のファイルを空にし、そこに記録を書くため。

import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import { tryLockExclusive, unlock } from "./flock";
import {
  formatAcquiredLine,
  formatReminderLine,
  formatWaitingLine,
  type Owner,
  parseOwner,
  serializeOwner,
  ticketName,
} from "./policy";

/** 鍵を取る間隔の既定。 */
const DEFAULT_POLL_MS = 500;

/** 待っている間の、短い知らせの間隔の既定。 */
const DEFAULT_REMINDER_MS = 30_000;

// 札を作り直す回数の上限。作り直しは、作った直後の札を、掃除が取り違えたときだけ起きる。
const TICKET_ATTEMPTS = 20;

/** 取った鍵。 */
export type Lease = {
  /** 鍵を返す。何度呼んでもよい。 */
  readonly release: () => void;
};

export type AcquireOptions = {
  /** 鍵と札を置くフォルダ。なければ作る。 */
  readonly dir: string;
  /** 持ち主の記録に書く、実行の名前。 */
  readonly label: string;
  /** 持ち主の記録に書く、作業の場所。 */
  readonly cwd: string;
  /** 鍵を取りに行く間隔(ミリ秒)。 */
  readonly pollMs?: number | undefined;
  /** 待っている間に、短い知らせを出す間隔(ミリ秒)。 */
  readonly reminderMs?: number;
  /** 中止の合図。待っている間に中止されたら、札を片付けて、この合図の理由で失敗する。 */
  readonly signal?: AbortSignal;
  /** 画面に出す1行を受け取る。 */
  readonly log?: (line: string) => void;
  /** 現在のミリ秒。着いた順と経過時間に使う。 */
  readonly now?: () => number;
  /** 排他の鍵を待たずに取る関数。既定は flock。鍵が取れないときの片付けを、テストで確かめるために替えられる。 */
  readonly tryLock?: (fd: number) => boolean;
};

type Ticket = {
  readonly path: string;
  readonly name: string;
  readonly fd: number;
};

// 自分のフォルダを、なければ作る。リンクか、ほかの利用者のものなら、投げる。
function ensureOwnFolder(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const found = lstatSync(path);
  if (!found.isDirectory() || found.uid !== userInfo().uid) {
    throw new Error(`${path} is not a folder of this user`);
  }
}

// 鍵のファイルを、なければ作って開く。リンクか、ほかの名前(ハードリンク)もあるファイルなら、投げる。
function openLock(path: string): number {
  const { O_RDWR, O_CREAT, O_NOFOLLOW } = constants;
  const fd = openSync(path, O_RDWR | O_CREAT | O_NOFOLLOW, 0o600);
  const opened = fstatSync(fd);
  if (opened.isFile() && opened.nlink <= 1) return fd;
  closeSync(fd);
  throw new Error(`${path} is not a file of the queue`);
}

function sameFile(fd: number, path: string): boolean {
  try {
    const onDisk = statSync(path);
    const open = fstatSync(fd);
    return onDisk.ino === open.ino && onDisk.dev === open.dev;
  } catch {
    return false;
  }
}

// 札を作り、すぐ鍵を付ける。作った直後の札を、ほかの待ち手の掃除が、鍵のない死んだ札と取り違えて
// 消すことがある。消えた札は、名前の指す先が自分の開いたファイルと違うので、作り直す。
function createTicket(
  ticketsDir: string,
  pid: number,
  now: () => number,
  tryLock: (fd: number) => boolean,
): Ticket {
  for (let attempt = 0; attempt < TICKET_ATTEMPTS; attempt += 1) {
    const name = ticketName(now(), pid, randomUUID().slice(0, 8));
    const path = join(ticketsDir, name);
    const fd = openSync(
      path,
      constants.O_RDWR | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
    let locked: boolean;
    try {
      locked = tryLock(fd);
    } catch (error) {
      // 鍵が使えない(flock が読み込めないなど)ときは、作った札を残さない。
      closeSync(fd);
      unlinkSync(path);
      throw error;
    }
    if (locked && sameFile(fd, path)) return { path, name, fd };
    closeSync(fd);
  }
  throw new Error("Could not create a queue ticket");
}

function removeTicket(ticket: Ticket): void {
  try {
    unlinkSync(ticket.path);
  } catch {
    // 掃除に先に消されていても、片付いていればよい。
  }
  closeSync(ticket.fd);
}

// 札を持つ実行が生きているか。鍵が取れる札は、持つ実行が死んでいるので、その場で消す。
function isTicketAlive(path: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDWR | constants.O_NOFOLLOW);
  } catch {
    return false;
  }
  try {
    if (!tryLockExclusive(fd)) return true;
    try {
      unlinkSync(path);
    } catch {
      // 別の掃除に先に消されていても、死んだ札が消えていればよい。
    }
    unlock(fd);
    return false;
  } finally {
    closeSync(fd);
  }
}

// 自分より先に着いて、まだ生きている札の数。死んだ札は、数える途中で消す。
function countAhead(ticketsDir: string, mine: string): number {
  const earlier = readdirSync(ticketsDir)
    .filter((name) => name.endsWith(".ticket") && name < mine)
    .toSorted();
  return earlier.filter((name) => isTicketAlive(join(ticketsDir, name))).length;
}

function readOwner(lockPath: string): Owner | undefined {
  try {
    return parseOwner(readFileSync(lockPath, "utf8"));
  } catch {
    return undefined;
  }
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 鍵を取る。ほかが持つか、先に待つ実行があるときは、順番が来るまで待つ。
 *
 * 待ち始めに1回、持ち主を伝える文を出す。その後は、`reminderMs` ごとに短い文を出す。
 * 待ってから始めるときは、始める前に1回出す。待たずに取れたときは、何も出さない。
 *
 * @param options - 置き場と持ち主の記録、間隔、中止の合図。
 * @returns 取った鍵。呼び出し側が `release` を呼ぶ。プロセスが終わるときは、自動で返す。
 */
export async function acquireLock(options: AcquireOptions): Promise<Lease> {
  const {
    dir,
    label,
    cwd,
    pollMs = DEFAULT_POLL_MS,
    reminderMs = DEFAULT_REMINDER_MS,
    signal,
    log = () => {},
    now = Date.now,
    tryLock = tryLockExclusive,
  } = options;
  const ticketsDir = join(dir, "tickets");
  const lockPath = join(dir, "lock");
  const openLockFile = () => {
    ensureOwnFolder(dir);
    ensureOwnFolder(ticketsDir);
    return openLock(lockPath);
  };
  let lockFd = openLockFile();

  let ticket: Ticket;
  try {
    ticket = createTicket(ticketsDir, process.pid, now, tryLock);
  } catch (error) {
    closeSync(lockFd);
    throw error;
  }

  const startedAt = now();
  let announced = false;
  let lastNoticeAt = startedAt;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const ahead = countAhead(ticketsDir, ticket.name);
      if (ahead === 0 && tryLock(lockFd)) {
        if (sameFile(lockFd, lockPath)) break;
        // 待つ間に、置き場ごと消されて、鍵のファイルが作り直された。
        // 消えたファイルの鍵では、新しいファイルを取った実行と同時に進んでしまう。開き直して取り直す。
        const reopened = openLockFile();
        unlock(lockFd);
        closeSync(lockFd);
        lockFd = reopened;
        continue;
      }

      const owner = readOwner(lockPath);
      const current = now();
      if (!announced) {
        announced = true;
        lastNoticeAt = current;
        const since =
          owner === undefined ? Number.NaN : Date.parse(owner.since);
        log(
          formatWaitingLine({
            owner,
            ahead,
            heldForMs: Number.isNaN(since) ? undefined : current - since,
          }),
        );
      } else if (current - lastNoticeAt >= reminderMs) {
        lastNoticeAt = current;
        log(
          formatReminderLine({ waitedMs: current - startedAt, owner, ahead }),
        );
      }
      await sleep(pollMs, signal);
    }
  } catch (error) {
    removeTicket(ticket);
    closeSync(lockFd);
    throw error;
  }

  removeTicket(ticket);
  ftruncateSync(lockFd, 0);
  writeSync(
    lockFd,
    serializeOwner({
      pid: process.pid,
      label,
      cwd,
      since: new Date(now()).toISOString(),
    }),
    0,
  );
  if (announced) log(formatAcquiredLine(now() - startedAt));

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off("exit", release);
    // 鍵を外す前に記録を消す。外した後に消すと、次の持ち主の記録を消してしまう。
    try {
      ftruncateSync(lockFd, 0);
    } catch {
      // 記録が消せなくても、鍵は外す。
    }
    unlock(lockFd);
    closeSync(lockFd);
  };
  // 正常な終わりと、`process.exit` でも返す。強制終了(kill -9)は、OS が返す。
  process.on("exit", release);
  return { release };
}
