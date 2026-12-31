import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

// 囲いの中のコマンドが、複製の `objects/` を直に書き換える攻撃を、テストで再現するための補助。
// git は、オブジェクトを読むときに中身のハッシュを照らさないので、書き換えたとおりの中身を返す。

/** オブジェクトの置き方。 */
export type Placement = "loose" | "packed";

export const PLACEMENTS: readonly Placement[] = ["loose", "packed"];

function git(
  args: readonly string[],
  stdin: Uint8Array | Bun.BunFile | "ignore" = "ignore",
): Buffer {
  const run = Bun.spawnSync(["git", ...args], {
    stdin,
    env: {
      PATH: process.env.PATH ?? "",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout;
}

/** loose のオブジェクトのファイルのパスを返す。 */
export function loosePath(clone: string, oid: string): string {
  return join(clone, "objects", oid.slice(0, 2), oid.slice(2));
}

/** 複製の pack をすべて開き、オブジェクトを1つずつ書き換えられるようにする。 */
export function unpackAll(clone: string): void {
  const folder = join(clone, "objects", "pack");
  const aside = mkdtempSync(join(tmpdir(), "unpack-"));
  for (const name of readdirSync(folder)) {
    renameSync(join(folder, name), join(aside, name));
  }
  for (const name of readdirSync(aside)) {
    if (!name.endsWith(".pack")) continue;
    git(
      [`--git-dir=${clone}`, "unpack-objects", "-q"],
      Bun.file(join(aside, name)),
    );
  }
  rmSync(aside, { recursive: true });
}

// 中身を1つだけ持つ pack を作り、索引の ID を `oid` に書き換えて、複製に置く。
function placeForgedPack(
  clone: string,
  oid: string,
  type: string,
  content: Uint8Array,
): void {
  const work = mkdtempSync(join(tmpdir(), "forge-"));
  const store = join(work, "store.git");
  git(["init", "--quiet", "--bare", store]);
  const at = [`--git-dir=${store}`];
  const real = git(
    [...at, "hash-object", "-t", type, "-w", "--stdin", "--literally"],
    content,
  )
    .toString()
    .trim();
  const base = git(
    [...at, "pack-objects", "--quiet", join(work, "pack")],
    Buffer.from(`${real}\n`),
  )
    .toString()
    .trim();
  const index = readFileSync(join(work, `pack-${base}.idx`));
  // 索引(版2)は、8バイトの頭、先頭のバイトごとの累計が256個、ID の順に並ぶ。
  const first = Number.parseInt(oid.slice(0, 2), 16);
  for (let byte = 0; byte < 256; byte += 1) {
    index.writeUInt32BE(byte < first ? 0 : 1, 8 + byte * 4);
  }
  Buffer.from(oid, "hex").copy(index, 8 + 256 * 4);
  const folder = join(clone, "objects", "pack");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `pack-${base}.pack`),
    readFileSync(join(work, `pack-${base}.pack`)),
  );
  writeFileSync(join(folder, `pack-${base}.idx`), index);
  rmSync(work, { recursive: true });
}

/**
 * オブジェクトの中身を、ID はそのままで、別のものに替える。
 *
 * @param clone bare の複製のフォルダ。
 * @param oid 偽るオブジェクトの ID(SHA-1)。
 * @param type 偽の中身の種類。
 * @param content 偽の中身。
 * @param placement 偽の中身を、loose に置くか、pack に置くか。
 */
export function forgeObject(
  clone: string,
  oid: string,
  type: string,
  content: Uint8Array | string,
  placement: Placement = "loose",
): void {
  if (readdirSync(join(clone, "objects", "pack")).length > 0) unpackAll(clone);
  const bytes = Buffer.from(content);
  const path = loosePath(clone, oid);
  if (existsSync(path)) rmSync(path);
  if (placement === "packed") {
    placeForgedPack(clone, oid, type, bytes);
    return;
  }
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    deflateSync(
      Buffer.concat([Buffer.from(`${type} ${bytes.byteLength}\0`), bytes]),
    ),
  );
}

/**
 * オブジェクトの中身を、同じ複製にある別のオブジェクトの中身に替える。
 *
 * @param clone bare の複製のフォルダ。
 * @param oid 偽るオブジェクトの ID(SHA-1)。
 * @param other 中身を写すオブジェクトの ID。
 * @param placement 偽の中身の置き方。
 */
export function forgeAs(
  clone: string,
  oid: string,
  other: string,
  placement: Placement = "loose",
): void {
  const at = [`--git-dir=${clone}`, "cat-file"];
  const type = git([...at, "-t", other])
    .toString()
    .trim();
  forgeObject(clone, oid, type, git([...at, type, other]), placement);
}
