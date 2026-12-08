import type { SymlinkEntry, TreeChange } from "@/server/domain/ci-files";

/** 複製を最新にした結果。失敗なら、その理由を人が読める文で持つ。 */
type SyncResult =
  | { readonly ok: true; readonly defaultBranch: string; readonly sha: string }
  | { readonly ok: false; readonly detail: string };

/**
 * コミットの木の中の1つの項目。
 *
 * `file` は通常のファイルと実行できるファイル、`symlink` はシンボリックリンク、`submodule` はサブモジュール。
 */
export type TreeEntry = {
  /** リポジトリ直下からのパス。 */
  readonly path: string;
  readonly kind: "file" | "symlink" | "submodule";
};

/**
 * 2つのコミットの木の差分の1件。
 *
 * `oldOid` と `newOid` は、前と後のオブジェクトの ID。ない側は null。サブモジュールでは、コミットの ID。
 * `added` と `deleted` は、足した行と消した行の数。バイナリ(中身に NUL がある、属性でバイナリとされた、`core.bigFileThreshold` を超えた)のファイルは、git が数えないので null。
 */
export type TreeDiffEntry = TreeChange & {
  readonly oldOid: string | null;
  readonly newOid: string | null;
  readonly added: number | null;
  readonly deleted: number | null;
};

/**
 * blob を読んだ結果。
 *
 * 中身に NUL があればバイナリとする（属性は見ない）。上限より大きければ、中身を読まない。
 * `text` は UTF-8 として読むので、不正なバイトは置き換わり、BOM は落ちる。NUL の判定には影響しない。
 */
export type BlobRead =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary" }
  | { readonly kind: "too_large" };

/**
 * 設定のファイル(と、あればルートの `CLAUDE.md`)だけを足すコミットを作った結果。
 *
 * `not_a_tree` は `.afk-factory` が木でなかった（シンボリックリンクなど）、
 * `unexpected_tree` は `config.json` が既にあったか、ルートに `CLAUDE.md`(大文字と小文字を区別しない)が既にあったか、作った木が足すファイルだけを足したものでなかった、
 * `git_failed` は git が失敗した。
 */
type ConfigCommitResult =
  | { readonly ok: true; readonly sha: string }
  | {
      readonly ok: false;
      readonly reason: "not_a_tree" | "git_failed" | "unexpected_tree";
    };

/** 作業ブランチのコミット。 */
type Commit = { readonly sha: string; readonly message: string };

/**
 * PR の参照のコミット。
 *
 * `parentCount` は親の数。マージのコミットは 2 以上。
 */
export type BranchCommit = {
  readonly sha: string;
  readonly parentCount: number;
  readonly message: string;
};

/** PR の参照を読んだ結果。失敗なら、その理由を人が読める文で持つ。 */
export type PullRequestCommits =
  | { readonly ok: true; readonly commits: readonly BranchCommit[] }
  | { readonly ok: false; readonly detail: string };

/**
 * ファクトリー専用の、リポジトリの複製と worktree を扱う。
 *
 * 利用者の手元の checkout には触らない。
 * リポジトリは `owner/name`(`fullName`)で指す。形の違う `fullName` は、`sync` と `pullRequestCommits` では失敗、ほかでは例外にする。
 * `sync` と `pullRequestCommits` のほかは、git を動かせないか、思わぬ失敗をしたときに例外を投げる。
 */
export interface GitWorkspace {
  /**
   * 複製を最新にする。なければ複製する。
   *
   * ネットワークを使うので、時間がかかることがある。例外は投げない。
   *
   * @param fullName GitHub の `owner/name`。
   * @returns 既定のブランチの名前と、その今の SHA。読めなければ失敗の理由。
   */
  sync(fullName: string): Promise<SyncResult>;
  /**
   * 複製に、ブランチの名前がすでにあるかを返す。
   *
   * 複製のローカルのブランチと、origin のブランチ(最後の `sync` の時点)の、どちらかにあれば使われているとみなす。
   * 名前の下にブランチがある場合(`a/b` があるときの `a`)も、同じ名前では作れないので使われているとみなす。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param branch 確かめるブランチの名前。
   */
  branchTaken(fullName: string, branch: string): Promise<boolean>;
  /**
   * 複製から、コミットの時点のファイルの中身を読む。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @param path リポジトリ直下からのパス。
   * @returns ファイルの中身。ないか、フォルダなら undefined。
   */
  readFile(
    fullName: string,
    sha: string,
    path: string,
  ): Promise<string | undefined>;
  /**
   * 複製から、コミットの時点のフォルダの下にある、すべてのファイルを返す。
   *
   * シンボリックリンクとサブモジュールも、その種類で返す。読む側が、中身を読めるファイルと取り違えないため。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @param dir リポジトリ直下からのフォルダのパス。空文字なら、リポジトリの全体。
   * @returns パスの名前の順の項目。フォルダがないか、ファイルなら空。
   */
  listFiles(
    fullName: string,
    sha: string,
    dir: string,
  ): Promise<readonly TreeEntry[]>;
  /**
   * 複製から、コミットの時点の、追跡しているすべてのファイルのパスを返す。
   *
   * シンボリックリンクとサブモジュールも、パスとして含む。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @returns リポジトリ直下からのパス。順は、git が並べる、パス全体のバイトの順(ロケールの順ではない)。読めなければ例外を投げる。
   */
  listPaths(fullName: string, sha: string): Promise<readonly string[]>;
  /**
   * 複製から、コミットの時点のフォルダを、そのまま書き出す。
   *
   * 実行ビット、バイナリ、シンボリックリンクを保つ。フォルダの中身が `dest` の直下に置かれる(`dir` のパスは付かない)。
   * `dest` がなければ作り、あれば同じ名前のファイルを上書きする。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @param dir リポジトリ直下からのフォルダのパス。コミットにあること。
   * @param dest 書き出す先のフォルダの絶対パス。
   */
  exportDirectory(
    fullName: string,
    sha: string,
    dir: string,
    dest: string,
  ): Promise<void>;
  /**
   * コミットから、新しいブランチの worktree を作る。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param path worktree を作るフォルダの絶対パス。
   * @param branch 作るブランチの名前。
   * @param sha ブランチの始まりのコミット。
   * @returns 作れたか。同じ名前のブランチがあるなど、git が断ると false。
   */
  createWorktree(
    fullName: string,
    path: string,
    branch: string,
    sha: string,
  ): Promise<boolean>;
  /**
   * コミットから、HEAD を切り離した worktree を作る。ブランチは作らない。
   *
   * 片付けは `removeWorktree` に、ブランチに null を渡して行う。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param path worktree を作るフォルダの絶対パス。
   * @param sha HEAD に置くコミット。
   * @returns 作れたか。git が断ると false。
   */
  createDetachedWorktree(
    fullName: string,
    path: string,
    sha: string,
  ): Promise<boolean>;
  /**
   * worktree の HEAD のコミットを返す。
   *
   * @param path worktree のフォルダの絶対パス。
   * @returns HEAD のコミットの SHA。読めなければ例外を投げる。
   */
  headCommit(path: string): Promise<string>;
  /**
   * worktree のフォルダが、git の worktree として残っているかを答える。
   *
   * 一時停止から再開するときに、続きの作業のフォルダが消されていないかを確かめる。ネットワークは使わない。
   *
   * @param path worktree のフォルダの絶対パス。
   */
  hasWorktree(path: string): Promise<boolean>;
  /**
   * worktree と、そのローカルのブランチを消す。
   *
   * worktree にコミットしていない変更があっても消す。
   * worktree もブランチもなければ、何もしない。
   * ほかの理由で消せないとき(ロックされた worktree、別の worktree が使うブランチなど)は、例外を投げる。
   *
   * @param fullName GitHub の `owner/name`。
   * @param path worktree のフォルダの絶対パス。
   * @param branch 消すローカルのブランチの名前。null なら、ブランチは消さない。
   */
  removeWorktree(
    fullName: string,
    path: string,
    branch: string | null,
  ): Promise<void>;
  /**
   * worktree の HEAD が指すブランチを返す。
   *
   * @param path worktree のフォルダの絶対パス。
   * @returns ブランチの名前(`refs/heads/` を除いたもの)。HEAD がブランチを指していなければ(detached HEAD など)null。
   */
  currentBranch(path: string): Promise<string | null>;
  /**
   * worktree の今のブランチで、コミットより後に足されたコミットを返す。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param sha 始まりのコミット。
   * @returns 古い順のコミット。最後が HEAD のコミット。`message` は本文と末尾の行を含む。
   */
  commitsSince(path: string, sha: string): Promise<readonly Commit[]>;
  /**
   * origin の PR の参照(`refs/pull/<番号>/head`)を1本だけ取り込み、コミットより後のコミットを返す。
   *
   * 取り込みは `sync` と同じく、ファクトリーが作る一時の bare から、明示した URL で行い、複製の設定を読ませない。
   * 取り込んだオブジェクトは複製に入れるが、参照は複製に書かない。
   * 最初の親だけをたどる。「ブランチを最新にする」のマージで入った、既定のブランチのコミットを並べないため。
   * 複製がないか、他のリポジトリのオブジェクトを借りていれば、取り込まずに失敗にする。
   * ネットワークを使うので、時間がかかることがある。例外は投げない。
   *
   * @param fullName GitHub の `owner/name`。
   * @param prNumber PR の番号。
   * @param from 始まりのコミット。結果に含めない。複製にあること。
   * @returns 古い順のコミット(`message` は本文と末尾の行を含む)。読めなければ失敗の理由。
   */
  pullRequestCommits(
    fullName: string,
    prNumber: number,
    from: string,
  ): Promise<PullRequestCommits>;
  /**
   * worktree の複製で、ブランチの先頭のコミットを返す。
   *
   * HEAD ではなく、ブランチの参照(`refs/heads/<branch>`)を読む。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param branch ブランチの名前(`refs/heads/` を除いたもの)。
   * @returns コミットの SHA。ブランチがなければ undefined。
   */
  branchHead(path: string, branch: string): Promise<string | undefined>;
  /**
   * worktree に、コミットしていない変更がないかを返す。
   *
   * 無視していない新しいファイルも、変更とみなす。
   *
   * @param path worktree のフォルダの絶対パス。
   */
  isClean(path: string): Promise<boolean>;
  /**
   * 2つのコミットの間に、変わったファイルを返す。
   *
   * 動かしたファイルは、元のパスを消し、新しいパスを足したものとして返す。
   * 種類だけが変わったファイル(ファイルからシンボリックリンクへ、など)は、変えたものとして返す。
   * コミットしていない変更は含めない。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param from 比べる元のコミット。
   * @param to 比べる先のコミット。HEAD やブランチではなく、SHA で渡す。
   * @returns 変わったファイルと、その変わり方と、前と後の mode（ない側は `000000`）。パスの名前の順。
   */
  changesSince(
    path: string,
    from: string,
    to: string,
  ): Promise<readonly TreeChange[]>;
  /**
   * worktree の、変わったか追跡していないファイルのパスを返す。
   *
   * 追跡していないフォルダは、中のファイルまで開く。名前の変更は、元と先のパスを別々に返す。
   *
   * @param path worktree のフォルダの絶対パス。
   * @returns worktree 直下からのパス。git の出力の順。読めなければ undefined。
   */
  changedPaths(path: string): Promise<readonly string[] | undefined>;
  /**
   * worktree の中に、ファイルを書く。親のフォルダは作る。
   *
   * 中身を差し替えるので、既にあれば上書きする。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param relativePath worktree 直下からのパス。
   * @param content 書く中身。
   * @returns 書けたか。`relativePath` が絶対パスか、外へ出るとき、途中がシンボリックリンクのとき、書けないときは false。
   */
  writeWorktreeFile(
    path: string,
    relativePath: string,
    content: string,
  ): Promise<boolean>;
  /**
   * 複製に、`baseSha` に `.afk-factory/config.json` と、あればルートの `CLAUDE.md` だけを足すコミットを作る。作業のフォルダは使わない。
   *
   * コミットは複製のオブジェクトに入れ、参照は書かない。
   * 作者と作成者は、git の既定（利用者の git の設定）に従う。
   * 作った後に、`baseSha` との差分が、挙げたファイルだけで、どれも書いた blob の `100644` の追加であることを確かめる。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param baseSha 親のコミット。
   * @param content 設定のファイルの中身。
   * @param message コミットのメッセージ。
   * @param claudeMd ルートの `CLAUDE.md` の中身。足さなければ省く。
   */
  commitConfig(
    fullName: string,
    baseSha: string,
    content: string,
    message: string,
    claudeMd?: string,
  ): Promise<ConfigCommitResult>;
  /**
   * worktree の今のブランチを、コミットまで進める(`git merge --ff-only`)。
   *
   * 作業ツリーも、そのコミットの木に合わせる。コミットしていない変更や、追跡していない新しいファイルが、進める先のファイルとぶつかるときは進められない。
   * `commitConfig` が作ったコミットを、実行のブランチに載せるために使う。フックは動かさない。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param sha 進める先のコミット。今のブランチの先頭の子孫であること。
   * @returns 進められたか。子孫でないとき、ぶつかるとき、16進のコミットの形でないときは false。git を動かせないときは例外を投げる。
   */
  fastForward(path: string, sha: string): Promise<boolean>;
  /**
   * worktree の中のファイルを、書いた文字のまま読む。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param relativePath worktree 直下からのパス。
   * @returns ファイルの中身。ないとき、絶対パスか外へ出るとき、途中か終わりがシンボリックリンクのとき、読めないときは undefined。
   */
  readWorktreeFile(
    path: string,
    relativePath: string,
  ): Promise<string | undefined>;
  /**
   * worktree の中のファイルを消す。
   *
   * シンボリックリンクなら、リンクだけを消し、指す先は消さない。既にないときも成功とする。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param relativePath worktree 直下からのパス。
   * @returns 消せたか(既にないことを含む)。`relativePath` が絶対パスか外へ出るとき、途中がシンボリックリンクのとき、消せないときは false。
   */
  removeWorktreeFile(path: string, relativePath: string): Promise<boolean>;
  /**
   * worktree で、git が、パスを無視するかを返す(`git check-ignore`)。
   *
   * リポジトリの `.gitignore` と、利用者の git の設定の除外を、git が読んだとおりに答える。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param relativePath worktree 直下からのパス。
   * @returns 無視するなら true。git が失敗したときは例外を投げる。
   */
  isIgnored(path: string, relativePath: string): Promise<boolean>;
  /**
   * コミットから今の作業ツリーまでの差分を、patch のファイルに書く。
   *
   * コミットしたもの、コミットしていない変更、無視していない新しいファイルを含める。
   * worktree を消す前に、作業を残すために使う。worktree の中は変えない。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param sha 比べる元のコミット。
   * @param file 書く patch のファイルの絶対パス。フォルダは先にあること。
   */
  writePatch(path: string, sha: string, file: string): Promise<void>;
  /**
   * 複製で、2つのコミットの木の差分を返す。作業のフォルダは使わない。
   *
   * 名前の変更を追わない。textconv と外部の差分コマンドは使わない。
   * 設定の `diff.ignoreSubmodules` と `.gitmodules` の `ignore` で、サブモジュールの変更を隠させない。
   * 足した行と消した行の数は、バイナリのファイルでは null になる(`TreeDiffEntry`)。
   * 複製の replace ref は効かせず、本物のオブジェクトを読む。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param from 比べる元のコミット。
   * @param to 比べる先のコミット。
   * @returns 差分の項目。パスの名前の順。
   */
  treeDiff(
    fullName: string,
    from: string,
    to: string,
  ): Promise<readonly TreeDiffEntry[]>;
  /**
   * 複製から、コミットの木のすべてのシンボリックリンクを返す。リンク先は返さない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @returns リンクのパス。木の順。
   */
  listSymlinks(fullName: string, sha: string): Promise<readonly SymlinkEntry[]>;
  /**
   * 複製から、blob をオブジェクトの ID で直接読む。
   *
   * `.gitattributes` や textconv で、見え方を偽らせないため、`cat-file` で読む。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param oid blob の ID。差分（`treeDiff`）から得たもの。blob でなければ(サブモジュールのコミットなど)失敗するので、呼ぶ側が除く。
   * @param maxBytes 読む大きさの上限（バイト）。超えれば中身を読まない。
   * @returns 読んだ結果。
   */
  readBlob(fullName: string, oid: string, maxBytes: number): Promise<BlobRead>;
  /**
   * 複製から、blob の大きさを、1回の `cat-file --batch-check` でまとめて読む。中身は読まない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param oids blob の ID。差分（`treeDiff`）から得たもの。16進でない ID、ない ID、blob でない ID があれば失敗する。
   * @returns blob の ID から大きさ（バイト）への表。空の `oids` なら、git を動かさずに空の表を返す。
   */
  blobSizes(
    fullName: string,
    oids: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
}
