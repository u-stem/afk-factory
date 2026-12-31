import type {
  CommitLinks,
  RunInView,
  VerifiedObjects,
} from "@/server/infrastructure/git/verified-objects";

// 1回にまとめて先読みするコミットの数。少なく始めて、たどるほど増やす。ふつう、共通の祖先は近くにあるため。
const FIRST_AHEAD = 64;
const MAX_AHEAD = 8192;

// 塗る色。1つ目から届くこと、2つ目から届くこと、見つけた共通の祖先より古いこと。
const FROM_FIRST = 1;
const FROM_SECOND = 2;
const FROM_BOTH = FROM_FIRST | FROM_SECOND;
const OLDER = 4;

// コミットの SHA が1行に1つ並ぶ出力から、SHA だけを取り出す。
function shasIn(stdout: string): string[] {
  return stdout.split("\n").filter((line) => /^[0-9a-f]+$/.test(line));
}

// 検算したコミットを、たどる順に先読みしながら渡す。
// 先読みする SHA は git に並べさせるが、信じない。中身は `VerifiedObjects` が検算し、たどる親は検算した中身から読む。
function createHistory(objects: VerifiedObjects, run: RunInView) {
  const known = new Set<string>();
  let ahead = FIRST_AHEAD;
  async function readAhead(sha: string): Promise<void> {
    const listed = await run(
      ["rev-list", `--max-count=${ahead}`, "--end-of-options", sha, "--"],
      "",
    );
    ahead = Math.min(ahead * 2, MAX_AHEAD);
    const next = [sha, ...shasIn(listed?.stdout ?? "")].filter(
      (candidate) => !known.has(candidate),
    );
    for (const candidate of next) known.add(candidate);
    await objects.prefetch([...new Set(next)]);
  }
  return {
    async root(sha: string): Promise<CommitLinks> {
      if (!known.has(sha)) await readAhead(sha);
      return objects.root(sha);
    },
    async linked(sha: string): Promise<CommitLinks> {
      if (!known.has(sha)) await readAhead(sha);
      return objects.linkedCommit(sha);
    },
  };
}

type Queued = CommitLinks & { readonly sha: string };

/**
 * 2つのコミットの、最も新しい共通の祖先(`git merge-base --all`)を、検算したコミットだけをたどって求める。
 *
 * git の答えは使わない。親を偽ったコミットの上では、git の答えも偽られるため。
 * 日時の新しいコミットから順に、どちらから届くかを塗る。
 * 残りがすべて、見つけた祖先より古くなったら終える。
 * 候補が2つ以上残ったときは、日時の並びが狂っていても、余分な候補を残さないよう、最後までたどる。
 *
 * @param objects 検算して読むもの。
 * @param run 先読みするコミットを並べる git を動かす関数。
 * @param first 1つ目のコミットの SHA。
 * @param second 2つ目のコミットの SHA。
 * @returns 共通の祖先の SHA。なければ空。
 * @throws どちらかが複製になければ、ふつうの失敗。途中のコミットがないか、中身が合わなければ `BrokenCloneError`。
 */
export async function verifiedMergeBases(
  objects: VerifiedObjects,
  run: RunInView,
  first: string,
  second: string,
): Promise<string[]> {
  const history = createHistory(objects, run);
  const colors = new Map<string, number>();
  // 日時の古い順に並べておき、末尾から取り出す。
  const queue: Queued[] = [];
  const candidates = new Set<string>();
  const colorOf = (sha: string) => colors.get(sha) ?? 0;

  function paint(sha: string, color: number, links: CommitLinks): void {
    colors.set(sha, colorOf(sha) | color);
    let low = 0;
    let high = queue.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((queue[middle]?.time ?? 0) < links.time) low = middle + 1;
      else high = middle;
    }
    queue.splice(low, 0, { ...links, sha });
  }

  async function walk(goOn: () => boolean): Promise<void> {
    while (goOn()) {
      const commit = queue.pop();
      if (commit === undefined) return;
      let color = colorOf(commit.sha);
      if ((color & FROM_BOTH) === FROM_BOTH) {
        candidates.add(commit.sha);
        color |= OLDER;
      }
      for (const parent of commit.parents) {
        if ((colorOf(parent) & color) === color) continue;
        paint(parent, color, await history.linked(parent));
      }
    }
  }

  const best = () =>
    [...candidates].filter((sha) => (colorOf(sha) & OLDER) === 0);

  paint(first, FROM_FIRST, await history.root(first));
  paint(second, FROM_SECOND, await history.root(second));
  await walk(() => queue.some(({ sha }) => (colorOf(sha) & OLDER) === 0));
  if (best().length > 1) await walk(() => true);
  return best();
}
