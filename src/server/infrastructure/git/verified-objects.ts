import { mkdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { deflateSync } from "node:zlib";

import { z } from "zod";

import type { TreeEntry } from "@/server/application/ports/git-workspace";
import { gitObjectId } from "@/server/infrastructure/git/blob-id";
import { writeEmptyRepository } from "@/server/infrastructure/git/isolated-view";
import type { CommandOutcome } from "@/server/infrastructure/process/spawn-command";

/**
 * 複製のオブジェクトの中身が、ID と合わないか、読めないことの失敗。
 *
 * 「ファイルがない」とは別の、必ず止める失敗である。複製は、次の `sync` が立て直す。
 */
export class BrokenCloneError extends Error {
  override readonly name = "BrokenCloneError";
}

/**
 * 見るためのリポジトリ(`writeIsolatedView`)で git を動かす関数。
 *
 * 標準出力は、1バイトを1文字(latin1)にして返す。動かせなければ undefined。
 */
export type RunInView = (
  args: readonly [string, ...string[]],
  stdin: string,
) => Promise<CommandOutcome | undefined>;

/** 検算したコミットの、使う欄。`time` はコミッターの日時(秒)で、読めなければ 0。 */
export type CommitLinks = {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly time: number;
};

/** 検算した木の項目。`path` は、呼ぶ側が渡したフォルダを含む、リポジトリ直下からのパス。 */
type VerifiedEntry = TreeEntry | VerifiedTree;

/** 検算した木の中のフォルダ。 */
type VerifiedTree = {
  readonly path: string;
  readonly kind: "tree";
  readonly oid: string;
};

// `cat-file --batch` の、見つかったオブジェクトの見出し。
const FOUND = z.tuple([
  z.string().regex(/^[0-9a-f]+$/),
  z.enum(["commit", "tree", "blob", "tag"]),
  z.string().regex(/^\d+$/),
]);

// 1回の `cat-file` で読む blob の数。中身をまとめてメモリに置く量を抑える。
const BLOB_CHUNK = 200;

// git が、オブジェクトを読めずに諦めたときの終了コード(`die`)。
const GIT_DIED = 128;

// `<コミット>:<パス>` と書けるパスか。git は `./` と `../` で始まるパスを断り、改行は入力の区切りと読む。
const NAMEABLE = /^(?!\.{1,2}(?:\/|$))[^\n\0]*$/;

type ObjectType = "commit" | "tree" | "blob";

// 木の項目の mode から、種類を決める。
function kindOf(mode: string): VerifiedEntry["kind"] {
  if (mode.startsWith("100")) return "file";
  if (mode === "120000") return "symlink";
  return mode === "160000" ? "submodule" : "tree";
}

type RawTreeEntry = {
  /** 1バイトを1文字にした名前。UTF-8 でない名前も、そのまま比べるため。 */
  readonly name: string;
  readonly kind: VerifiedEntry["kind"];
  readonly oid: string;
};

// 木の中身を読む。項目は `<mode> <name>\0<ID のバイト>` の形。検算した後の中身なので、形は確かめない。
function parseTree(bytes: Buffer, idLength: number): RawTreeEntry[] {
  const entries: RawTreeEntry[] = [];
  let at = 0;
  while (at < bytes.length) {
    const space = bytes.indexOf(" ", at);
    const nul = bytes.indexOf(0, space);
    const end = nul + 1 + idLength / 2;
    entries.push({
      kind: kindOf(bytes.toString("latin1", at, space)),
      name: bytes.toString("latin1", space + 1, nul),
      oid: bytes.toString("hex", nul + 1, end),
    });
    at = end;
  }
  return entries;
}

// コミットの見出しを読む。`tree` の行の後に、`parent` の行が続く。
function parseCommit(bytes: Buffer): CommitLinks {
  const text = bytes.toString("latin1");
  const header = text.slice(0, `${text}\n\n`.indexOf("\n\n"));
  const valuesOf = (name: string) =>
    header
      .split("\n")
      .filter((line) => line.startsWith(`${name} `))
      .map((line) => line.slice(name.length + 1));
  return {
    tree: valuesOf("tree").join(""),
    parents: valuesOf("parent"),
    time: Number(/^committer .* (\d+) [+-]\d+$/m.exec(header)?.[1] ?? 0),
  };
}

// オブジェクトを、種類と ID で引く鍵。
function keyOf(type: string, oid: string): string {
  return `${type} ${oid}`;
}

// `cat-file --batch` の出力から、中身が ID と合うオブジェクトだけを取り出す。
function genuineIn(stdout: string): Map<string, Buffer> {
  const output = Buffer.from(stdout, "latin1");
  const genuine = new Map<string, Buffer>();
  let at = 0;
  while (at < output.length) {
    const newline = output.indexOf("\n", at);
    if (newline === -1) break;
    const header = FOUND.safeParse(
      output.toString("latin1", at, newline).split(" "),
    );
    at = newline + 1;
    // `missing` などの、中身のない答え。
    if (!header.success) continue;
    const [oid, type, size] = header.data;
    const bytes = output.subarray(at, at + Number(size));
    at += bytes.length + 1;
    if (gitObjectId(type, bytes, oid.length) === oid) {
      genuine.set(keyOf(type, oid), bytes);
    }
  }
  return genuine;
}

function missingCommit(label: string, sha: string): Error {
  return new Error(
    `git ${label} failed: the commit ${sha} could not be read from the clone`,
  );
}

/** コミットの SHA からたどって、中身のハッシュを照らしながら、複製を読むもの。 */
export type VerifiedObjects = {
  /**
   * 名前のオブジェクトを、まとめて先に読んでおく。git の起動の数を減らすためだけのもの。
   *
   * 合わないものは捨てる。要るものなら、後の読み出しが読み直して、失敗にする。
   *
   * @param names SHA か、`<SHA>:<パス>`。
   */
  prefetch(names: readonly string[]): Promise<void>;
  /**
   * 起点のコミットを読む。
   *
   * @throws ないときは、ふつうの失敗。複製が知らないコミットを、呼ぶ側が渡しただけのことがあるため。
   */
  root(sha: string): Promise<CommitLinks>;
  /**
   * 検算した中身が名指すコミットを読む。
   *
   * @throws ないか、合わなければ `BrokenCloneError`。
   */
  linkedCommit(sha: string): Promise<CommitLinks>;
  /**
   * コミットの木から、パスの項目を引く。空のパスは、根の木。
   *
   * @returns 項目。検算した木に、そのパスがなければ undefined。
   */
  find(sha: string, path: string): Promise<VerifiedEntry | undefined>;
  /**
   * 木の下の、フォルダでないすべての項目を、git が並べる順で返す。
   *
   * @param tree `find` が返した、フォルダの項目。
   */
  files(tree: VerifiedTree): Promise<TreeEntry[]>;
  /** blob の中身を、いくつかずつ読んで、1つずつ渡す。 */
  eachBlob(
    oids: readonly string[],
    visit: (oid: string, bytes: Buffer) => void,
  ): Promise<void>;
  /** blob を1つ読む。 */
  blob(oid: string): Promise<Buffer>;
  /**
   * フォルダの木と、その下のすべてのオブジェクトだけを持つ、新しいリポジトリを書く。
   *
   * 中身のハッシュを検算しない git のコマンド(`git archive`)に、検算した中身だけを読ませるため。
   *
   * @param tree `find` が返した、フォルダの項目。
   * @param dir 書くフォルダ。まだないこと。
   * @param settings リポジトリの設定に足す文。
   */
  copyTree(tree: VerifiedTree, dir: string, settings: string): Promise<void>;
};

/**
 * 複製のオブジェクトを、検算しながら読むものを作る。
 *
 * git は、オブジェクトを読むときに、中身のハッシュを確かめない。
 * 囲いの中のコマンドは、複製の `objects/` に書けるので、どのオブジェクトの中身も、別のものに替えられる。
 * そこで、信頼する SHA のコミットから、木、blob の順に、読んだ中身のハッシュを、それを名指した ID と照らす。
 * 読んだコミットと木は、この読み手の中で使い回す。1つの操作ごとに作る。
 *
 * @param run 見るためのリポジトリで git を動かす関数。中身は、答えたものを必ず検算するので、信じない。
 * @param label 失敗の文に書く、git の操作の名前。
 * @returns 読み手。
 */
export function createVerifiedObjects(
  run: RunInView,
  label: string,
): VerifiedObjects {
  const cache = new Map<string, Buffer>();

  // 名前のオブジェクトを読む。git が途中で諦めたら、そこまでの答えを使う。
  async function batch(names: readonly string[]): Promise<Map<string, Buffer>> {
    const outcome = await run(
      ["cat-file", "--batch"],
      names.map((name) => `${name}\n`).join(""),
    );
    if (outcome === undefined) {
      throw new Error(`git ${label} could not run or did not finish`);
    }
    // 中身を読めないオブジェクトがあると、git は途中で諦める。ほかの終わり方(合図で止められたなど)は、複製のせいではない。
    if (outcome.exitCode !== 0 && outcome.exitCode !== GIT_DIED) {
      throw new Error(`git ${label} failed: ${outcome.stderr.trim()}`);
    }
    return genuineIn(outcome.stdout);
  }

  // 読んだものから、検算した中身が名指すオブジェクトを引く。ないか、合わなければ、複製が壊れている。
  function required(
    type: ObjectType,
    oid: string,
    read: ReadonlyMap<string, Buffer>,
  ): Buffer {
    const bytes = read.get(keyOf(type, oid));
    if (bytes === undefined) {
      throw new BrokenCloneError(
        `git ${label} failed: the ${type} ${oid} in the clone is missing or its content does not match its id`,
      );
    }
    return bytes;
  }

  // 覚えていないオブジェクトだけを読み、覚えているものと合わせて返す。読んだものは覚えない。
  async function readMissing(
    type: ObjectType,
    oids: readonly string[],
  ): Promise<ReadonlyMap<string, Buffer>> {
    const missing = oids.filter((oid) => !cache.has(keyOf(type, oid)));
    return missing.length === 0
      ? cache
      : new Map([...cache, ...(await batch(missing))]);
  }

  // 木を読んで、覚える。
  async function readTrees(oids: readonly string[]): Promise<void> {
    const read = await readMissing("tree", oids);
    for (const oid of oids) {
      cache.set(keyOf("tree", oid), required("tree", oid, read));
    }
  }

  // `readTrees` で読んだ木の項目。
  function entriesOf(tree: string): RawTreeEntry[] {
    return parseTree(required("tree", tree, cache), tree.length);
  }

  // 木とその下のすべての木を、深さごとにまとめて読み、ID を返す。
  async function readTreesUnder(tree: string): Promise<ReadonlySet<string>> {
    const all = new Set<string>();
    let level = [tree];
    while (level.length > 0) {
      await readTrees(level);
      for (const oid of level) all.add(oid);
      const next = level
        .flatMap(entriesOf)
        .filter((entry) => entry.kind === "tree" && !all.has(entry.oid))
        .map((entry) => entry.oid);
      level = [...new Set(next)];
    }
    return all;
  }

  // `readTreesUnder` で読んだ木の下の、フォルダでない項目。
  function list(tree: VerifiedTree): TreeEntry[] {
    return entriesOf(tree.oid).flatMap(({ name, kind, oid }) => {
      const path = posix.join(
        tree.path,
        Buffer.from(name, "latin1").toString(),
      );
      return kind === "tree"
        ? list({ path, kind, oid })
        : [{ path, kind, oid }];
    });
  }

  async function prefetch(names: readonly string[]): Promise<void> {
    for (const [key, bytes] of await batch(names)) cache.set(key, bytes);
  }

  async function root(sha: string): Promise<CommitLinks> {
    const key = keyOf("commit", sha);
    if (!cache.has(key)) await prefetch([sha]);
    const bytes = cache.get(key);
    if (bytes !== undefined) return parseCommit(bytes);
    // 複製にないのか、あるのに中身が合わないのかを、分けて伝える。
    const probe = await run(["cat-file", "-e", sha], "");
    if (probe?.exitCode === 0) {
      throw new BrokenCloneError(
        `git ${label} failed: the content of the commit ${sha} in the clone does not match its id`,
      );
    }
    throw missingCommit(label, sha);
  }

  async function eachBlob(
    oids: readonly string[],
    visit: (oid: string, bytes: Buffer) => void,
  ): Promise<void> {
    for (let at = 0; at < oids.length; at += BLOB_CHUNK) {
      const chunk = oids.slice(at, at + BLOB_CHUNK);
      const read = await readMissing("blob", chunk);
      for (const oid of chunk) visit(oid, required("blob", oid, read));
    }
  }

  return {
    prefetch,
    root,
    eachBlob,

    async linkedCommit(sha) {
      const read = await readMissing("commit", [sha]);
      return parseCommit(required("commit", sha, read));
    },

    async find(sha, path) {
      // git と同じく、末尾の `/` は1つだけ読み飛ばす。
      const names = path === "" ? [] : path.replace(/\/$/, "").split("/");
      if (NAMEABLE.test(path)) {
        await prefetch([
          sha,
          ...["", ...names].map(
            (_name, depth) => `${sha}:${names.slice(0, depth).join("/")}`,
          ),
        ]);
      }
      const { tree } = await root(sha);
      let item: VerifiedEntry = { path, kind: "tree", oid: tree };
      for (const name of names) {
        if (item.kind !== "tree") return undefined;
        await readTrees([item.oid]);
        const raw = Buffer.from(name).toString("latin1");
        const entry: RawTreeEntry | undefined = entriesOf(item.oid).find(
          (candidate) => candidate.name === raw,
        );
        if (entry === undefined) return undefined;
        item = { path, kind: entry.kind, oid: entry.oid };
      }
      // 根の木がないことは、呼ぶ側が項目を使わなくても、見落とさない。
      if (item.kind === "tree") await readTrees([item.oid]);
      return item;
    },

    async files(tree) {
      await readTreesUnder(tree.oid);
      return list(tree);
    },

    async blob(oid) {
      return required("blob", oid, await readMissing("blob", [oid]));
    },

    async copyTree(tree, dir, settings) {
      const trees = await readTreesUnder(tree.oid);
      writeEmptyRepository(dir, tree.oid.length, settings);
      const objects = join(dir, "objects");
      for (const oid of trees) {
        writeLooseObject(objects, "tree", oid, required("tree", oid, cache));
      }
      const blobs = list(tree)
        .filter((entry) => entry.kind !== "submodule")
        .map((entry) => entry.oid);
      await eachBlob([...new Set(blobs)], (oid, bytes) => {
        writeLooseObject(objects, "blob", oid, bytes);
      });
    },
  };
}

function writeLooseObject(
  objects: string,
  type: ObjectType,
  oid: string,
  bytes: Uint8Array,
): void {
  const folder = join(objects, oid.slice(0, 2));
  mkdirSync(folder, { recursive: true });
  const header = Buffer.from(`${type} ${bytes.byteLength}\0`);
  writeFileSync(
    join(folder, oid.slice(2)),
    deflateSync(Buffer.concat([header, bytes])),
  );
}
