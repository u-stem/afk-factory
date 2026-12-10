import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// commit-graph のファイルの形式(`Documentation/technical/commit-graph-format`)の値。
const HEADER_BYTES = 8;
const CHUNK_COUNT_OFFSET = 6;
const CHUNK_ENTRY_BYTES = 12;
const OID_BYTES = 20;
// 1コミットの記録は、木の ID(20)、1つ目の親(4)、2つ目の親(4)、世代と時刻(8)。
const COMMIT_RECORD_BYTES = 36;
const SECOND_PARENT_OFFSET = OID_BYTES + 4;
// 「親がない」ことを表す位置の値。
const NO_PARENT = 0x70000000;

type Chunk = { readonly offset: number; readonly length: number };

// チャンクの表から、名前のチャンクの場所を引く。
function chunkOf(graph: Buffer, name: string): Chunk {
  const count = graph.readUInt8(CHUNK_COUNT_OFFSET);
  for (let index = 0; index < count; index += 1) {
    const entry = HEADER_BYTES + index * CHUNK_ENTRY_BYTES;
    if (graph.subarray(entry, entry + 4).toString("latin1") === name) {
      const offset = Number(graph.readBigUInt64BE(entry + 4));
      const next = Number(graph.readBigUInt64BE(entry + CHUNK_ENTRY_BYTES + 4));
      return { offset, length: next - offset };
    }
  }
  throw new Error(`the commit-graph has no ${name} chunk`);
}

/**
 * 複製の commit-graph を書き、マージのコミットを、親が1つのコミットだと偽らせる。
 *
 * 2つ目の親の位置を「親なし」に書き換える。git は commit-graph の親を、オブジェクトと照らさずに信じる。
 * ファイルは読み取り専用で書かれるので、消してから書き直す。末尾の検査用のハッシュは、直さない。
 * 偽の commit-graph を、エージェントが複製の `objects/info` に置く攻撃を、テストで再現するための補助である。
 *
 * @param gitDir bare の複製のフォルダ。
 * @param merge 親が1つに見えるようにするマージのコミットの SHA(SHA-1)。
 * @param git 複製で git を動かし、標準出力を返す関数。
 */
export function forgeMergeAsSingleParent(
  gitDir: string,
  merge: string,
  git: (...args: string[]) => string,
): void {
  git("--git-dir", gitDir, "commit-graph", "write", "--reachable");
  const path = join(gitDir, "objects", "info", "commit-graph");
  const graph = readFileSync(path);
  const ids = chunkOf(graph, "OIDL");
  const commits = chunkOf(graph, "CDAT");
  for (let index = 0; index < ids.length / OID_BYTES; index += 1) {
    const start = ids.offset + index * OID_BYTES;
    if (graph.subarray(start, start + OID_BYTES).toString("hex") === merge) {
      graph.writeUInt32BE(
        NO_PARENT,
        commits.offset + index * COMMIT_RECORD_BYTES + SECOND_PARENT_OFFSET,
      );
      rmSync(path);
      writeFileSync(path, graph);
      return;
    }
  }
  throw new Error(`the commit-graph does not list ${merge}`);
}
