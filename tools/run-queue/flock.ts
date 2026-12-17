// flock(2) を、Bun の FFI で呼ぶ。
// 鍵は、開いたファイルに付く。持つプロセスが死ぬと(kill -9 でも)、OS が外す。
// そのため、pid の生死や pid の使い回しを調べる必要がない。
// 外部のパッケージは使わない。macOS と Linux の libc にある関数を呼ぶだけである。

import { dlopen, FFIType } from "bun:ffi";

// 値は、macOS と Linux で同じ。
const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;

type Flock = (fd: number, operation: number) => number;

let cached: Flock | undefined;

function loadFlock(): Flock {
  if (cached !== undefined) return cached;
  const library =
    process.platform === "darwin"
      ? "libSystem.B.dylib"
      : process.platform === "linux"
        ? "libc.so.6"
        : undefined;
  if (library === undefined) {
    throw new Error(`flock is not available on ${process.platform}`);
  }
  const { symbols } = dlopen(library, {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  });
  cached = symbols.flock;
  return cached;
}

/**
 * ファイルの排他の鍵を、待たずに取ろうとする。
 *
 * @param fd - 開いたファイルの記述子。鍵はこの記述子(を開いた記録)に付く。
 * @returns 取れたら `true`。ほかが持っていれば `false`。
 */
export function tryLockExclusive(fd: number): boolean {
  return loadFlock()(fd, LOCK_EX | LOCK_NB) === 0;
}

/** 取った鍵を外す。記述子を閉じても外れるが、先に外すと閉じる前に譲れる。 */
export function unlock(fd: number): void {
  loadFlock()(fd, LOCK_UN);
}
