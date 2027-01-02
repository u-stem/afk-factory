import type { SymlinkEntry, TreeChange } from "@/server/domain/ci-files";
import type { GitIdentity } from "@/server/domain/git-identity";
import type { MergeConflict } from "@/server/domain/merge-conflict";
import type { NameUse } from "@/server/domain/name-uses";

/**
 * 複製を最新にした結果。失敗なら、その理由を人が読める文で持つ。
 *
 * `empty` は、origin にコミットが1つもないために失敗したこと。それ以外の失敗では、ない。
 */
type SyncResult =
  | {
      readonly ok: true;
      readonly defaultBranch: string;
      readonly sha: string;
      /** 求めたブランチの先頭。求めなかったか、origin にブランチがなければ、ない。 */
      readonly branchHead?: string;
    }
  | {
      readonly ok: false;
      readonly detail: string;
      readonly empty?: boolean;
    };

/**
 * コミットの木の中の1つの項目。
 *
 * `file` は通常のファイルと実行できるファイル、`symlink` はシンボリックリンク、`submodule` はサブモジュール。
 */
export type TreeEntry = {
  /** リポジトリ直下からのパス。 */
  readonly path: string;
  readonly kind: "file" | "symlink" | "submodule";
  /** git のオブジェクトの ID。ファイルでは blob の ID で、フィルタや属性の変換を通る前の中身から決まる。 */
  readonly oid: string;
};

/**
 * 2つのコミットの木の差分の1件。
 *
 * `oldOid` と `newOid` は、前と後のオブジェクトの ID。ない側は null。サブモジュールでは、コミットの ID。
 * `added` と `deleted` は、足した行と消した行の数。バイナリ(中身に NUL がある、`core.bigFileThreshold` を超えた)のファイルは、git が数えないので null。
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
 * `text` は UTF-8 として読むので、不正なバイトは置き換わり、BOM は落ちる(`readBlob` の `keepBom` で残せる)。NUL の判定には影響しない。
 */
export type BlobRead =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary" }
  | { readonly kind: "too_large" };

/**
 * コミットの木の中の、1つのパスを読んだ結果。
 *
 * ファイルがないことと、読めないことを分ける。`not_regular` は、普通のファイル(mode が 100644 か 100755 の blob)でないもの。
 * シンボリックリンク、サブモジュール、フォルダが当たる。中身は読まない。
 * `text` は UTF-8 として読むので、不正なバイトは置き換わり、BOM は落ちる。
 */
export type TreeFileRead =
  | { readonly kind: "absent" }
  | { readonly kind: "not_regular" }
  | { readonly kind: "too_large" }
  | { readonly kind: "binary" }
  | { readonly kind: "text"; readonly text: string };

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

/** PR の先頭を取り込んだ結果。失敗なら、その理由を人が読める文で持つ。 */
type PullRequestHead =
  | { readonly ok: true; readonly sha: string }
  | { readonly ok: false; readonly detail: string };

/**
 * PR の先頭と既定のブランチの先頭を合わせてみた結果(`mergeForResolution`)。
 *
 * - `clean`: 衝突なしで合わさる。解消は要らない
 * - `conflicts`: 衝突があり、すべてが解消させられる種類(`SUPPORTED_CONFLICT_KINDS`)である
 * - `unsupported`: 解消させられない衝突を含む(バイナリ、サブモジュール、mode、ディレクトリとファイル、知らない種類)か、
 *   git の出力を読めなかった。`reasons` は、理由の短い名前で、パスは含まない。コミットは作らない
 *
 * `mergeCommit` は、自動のマージの木を持つコミット(親は、PR の先頭と既定のブランチの先頭の順)。`conflicts` の木は、衝突の印を含む。
 * 複製のオブジェクトに入っているので、worktree をこのコミットへ動かせる。参照は作らない。
 */
export type MergeForResolution =
  | { readonly kind: "clean"; readonly mergeCommit: string }
  | {
      readonly kind: "conflicts";
      readonly mergeCommit: string;
      readonly conflicts: readonly MergeConflict[];
    }
  | { readonly kind: "unsupported"; readonly reasons: readonly string[] };

/** `sealMerge` に渡す、マージのコミットを作る材料。 */
export type SealMergeInput = {
  /** 作者とコミッターの名前とメールアドレス。呼ぶ側が、準備のときに読んで確かめた値(`readIdentity`)を渡す。 */
  readonly author: GitIdentity;
  /** 木を写すコミット。検証を通った、エージェントの作業の先頭。 */
  readonly head: string;
  /** 1つ目の親。解消の前の、PR のブランチの先頭。 */
  readonly previousHead: string;
  /** 2つ目の親。解消が合わせた、既定のブランチの先頭。 */
  readonly target: string;
  /** 既定のブランチの名前。コミットの題に書く。 */
  readonly defaultBranch: string;
  /** PR のブランチの名前。コミットの題に書く。 */
  readonly branch: string;
  /** コミットの末尾に付ける署名。この実行の署名(`commitSignatureOf`)を渡す。 */
  readonly signature: string;
  /** 作者とコミッターの日時。呼ぶ側が決める。同じ入力で同じコミットになる。 */
  readonly at: Date;
};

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
   * @param branch 先頭も知りたい、origin のブランチの名前(`refs/heads/` を除いたもの)。省くと、読まない。
   *   先頭は、今の fetch の結果から返す。複製の `refs/remotes/origin/` は読まない。複製の中の参照は、残ったプロセスが書き換えられるため。
   * @returns 既定のブランチの名前と、その今の SHA。`branch` を渡したときは、その先頭の SHA も返す(origin にブランチがなければ、ない)。
   *   読めなければ失敗の理由。
   */
  sync(fullName: string, branch?: string): Promise<SyncResult>;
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
   * @returns パスの名前の順の項目。空になるのは、コミットが読めて、`dir` が、ないフォルダか、ファイルか、空のフォルダのときだけ。
   * @throws コミットを読めないとき(複製にない、壊れている)。`dir` が空文字のときは、木を読めなければ、いつも投げる。空の答えと取り違えさせない。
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
   * @param untrusted 信頼しない木(レビューする PR の先頭)か。真なら、この worktree で動かす git は、利用者とシステムの git の設定と属性を読まない。属性が指す外部コマンド(textconv、filter、LFS の smudge)を、動かさないため。省くと偽。
   * @returns 作れたか。フォルダがもうあるか、git が断ると false。
   */
  createWorktree(
    fullName: string,
    path: string,
    branch: string,
    sha: string,
    untrusted?: boolean,
  ): Promise<boolean>;
  /**
   * 複製で、`ancestor` が `descendant` の祖先か(同じコミットも含む)を答える。
   *
   * 複製の履歴を偽る置き場(`info/grafts`、`shallow`、commit-graph、置き換えのオブジェクト)は読まず、
   * 複製のオブジェクトだけを借りる、参照のない一時のリポジトリで答える。エージェントは複製に書けるため。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param ancestor 祖先かを確かめるコミットの SHA。複製にあること。
   * @param descendant 子孫かを確かめるコミットの SHA。複製にあること。
   * @returns 祖先なら true。SHA の形でなければ、複製にないコミットなら、例外を投げる。
   */
  isAncestor(
    fullName: string,
    ancestor: string,
    descendant: string,
  ): Promise<boolean>;
  /**
   * 複製で、2つのコミットの共通の祖先(merge base)を返す。
   *
   * `isAncestor` と同じく、参照のない一時のリポジトリで答える。
   * 共通の祖先がちょうど1つに決まらないとき(ない、2つ以上ある)は、どれとも決めずに undefined を返す。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param first 1つ目のコミットの SHA。複製にあること。
   * @param second 2つ目のコミットの SHA。複製にあること。
   * @returns 共通の祖先がちょうど1つなら、その SHA。そうでなければ undefined。SHA の形でなければ、複製にないコミットなら、例外を投げる。
   */
  mergeBase(
    fullName: string,
    first: string,
    second: string,
  ): Promise<string | undefined>;
  /**
   * worktree を、ブランチがコミットを指す状態に揃える。コミットしていない変更も、新しいファイルも消す。
   *
   * worktree のフォルダがなければ、複製から作り直す。あれば、その中でブランチをコミットへ動かし、ブランチに切り替える。
   * ブランチが別の場所を指していても、HEAD がブランチを離れていても、コミットに揃える。
   * git が無視するファイル(`node_modules` など)は残す。
   * 準備の前に、PR のブランチの先頭へ揃えることと、修正の実行の失敗の後に、前の先頭へ戻すことに使う。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param path worktree のフォルダの絶対パス。
   * @param branch 揃えるブランチの名前。
   * @param sha ブランチを動かす先のコミット。複製にあること。
   */
  restoreWorktree(
    fullName: string,
    path: string,
    branch: string,
    sha: string,
  ): Promise<void>;
  /**
   * worktree のフォルダが、git の worktree として、その作業ごとの複製と一緒に残っているかを答える。
   *
   * 一時停止から再開するときに、続きの作業のフォルダが消されていないかを確かめる。ネットワークは使わない。
   * 前の版が共有の複製から作った worktree は、複製がないので、残っていないと答える。
   *
   * @param path worktree のフォルダの絶対パス。
   */
  hasWorktree(path: string): Promise<boolean>;
  /**
   * worktree と、その作業ごとの複製を消す。
   *
   * コミットしていない変更も、取り込んでいないコミットも消える。なければ、何もしない。
   * 前の版が共有の複製に作った、worktree の記録とブランチも消す。
   *
   * @param fullName GitHub の `owner/name`。
   * @param path worktree のフォルダの絶対パス。
   * @param branch 前の版が共有の複製に作ったブランチの名前。null なら、そのブランチは残す。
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
   * 複製で、`base` の後から `head` までのコミットを返す。
   *
   * `isAncestor` と同じく、参照のない一時のリポジトリで読む。コミットは SHA だけで指し、参照は読まない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param base 始まりのコミットの SHA。結果に含めない。複製にあること。
   * @param head 終わりのコミットの SHA。結果に含める。複製にあること。
   * @param options `firstParent` が真なら、最初の親だけをたどる。マージで入った、ほかのブランチのコミットを並べないため。省くと、すべての親をたどる。`noMerges` が真なら、親が2つ以上のコミットを並べない。省くと、並べる。
   * @returns 古い順のコミット。`message` は本文と署名を含む。SHA の形でなければ、複製にないコミットなら、例外を投げる。
   */
  commitsBetween(
    fullName: string,
    base: string,
    head: string,
    options?: {
      readonly firstParent?: boolean;
      readonly noMerges?: boolean;
    },
  ): Promise<readonly Commit[]>;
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
   * @returns 古い順のコミット(`message` は本文と署名を含む)。読めなければ失敗の理由。
   */
  pullRequestCommits(
    fullName: string,
    prNumber: number,
    from: string,
  ): Promise<PullRequestCommits>;
  /**
   * PR の先頭のコミットを、複製に取り込み、その SHA を返す。
   *
   * 取り込みは `pullRequestCommits` と同じく、ファクトリーが作る一時の bare から、明示した URL で行い、複製の設定を読ませない。
   * PR の参照(`refs/pull/<番号>/head`)を読む。同じリポジトリのブランチの PR も、フォークの PR も、リポジトリの側にこの参照があるので、フォークには触れない。
   * 取り込んだオブジェクトは複製に入れるが、参照は複製に書かない。返った SHA は、複製のオブジェクトで指せる。
   * 複製がないか、他のリポジトリのオブジェクトを借りていれば、取り込まずに失敗にする。
   * ネットワークを使うので、時間がかかることがある。例外は投げない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param prNumber PR の番号。
   * @returns PR の先頭のコミットの SHA。読めなければ失敗の理由。
   */
  fetchPullRequestHead(
    fullName: string,
    prNumber: number,
  ): Promise<PullRequestHead>;
  /**
   * 作業のフォルダのブランチの先頭のコミットを、共有の複製に取り込み、その SHA を返す。
   *
   * HEAD ではなく、ブランチの参照(`refs/heads/<branch>`)を読む。
   * 作業のコマンドは、共有の複製に書けず、作業ごとの複製にだけコミットを書く。ここで取り込むまで、ほかの操作は、そのコミットを読めない。
   * 取り込むときに、git が中身から ID を計算し直すので、返した SHA の中身は、偽られていない。
   *
   * @param fullName GitHub の `owner/name`。
   * @param path worktree のフォルダの絶対パス。
   * @param branch ブランチの名前(`refs/heads/` を除いたもの)。
   * @returns コミットの SHA。ブランチがなければ undefined。中身が ID と合わないなど、取り込めなければ、例外を投げる。
   */
  branchHead(
    fullName: string,
    path: string,
    branch: string,
  ): Promise<string | undefined>;
  /**
   * worktree に、コミットしていない変更がないかを返す。
   *
   * 無視していない新しいファイルも、変更とみなす。
   *
   * @param path worktree のフォルダの絶対パス。
   */
  isClean(path: string): Promise<boolean>;
  /**
   * 複製で、2つのコミットの間に、変わったファイルを返す。
   *
   * 動かしたファイルは、元のパスを消し、新しいパスを足したものとして返す。
   * 種類だけが変わったファイル(ファイルからシンボリックリンクへ、など)は、変えたものとして返す。
   * コミットしていない変更は含めない。
   * 作業のフォルダは使わない。参照のない一時のリポジトリで、SHA だけで読む。
   * 作業のフォルダの設定で、差分を絞らせないためである。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param from 比べる元のコミットの SHA。複製にあること。
   * @param to 比べる先のコミットの SHA。複製にあること。
   * @returns 変わったファイルと、その変わり方と、前と後の mode（ない側は `000000`）。パスの名前の順。SHA の形でなければ、複製にないコミットなら、例外を投げる。
   */
  changesSince(
    fullName: string,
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
   * worktree で、git が、パスを無視するかを返す(`git check-ignore`)。
   *
   * リポジトリの `.gitignore` と、利用者の git の設定の除外を、git が読んだとおりに答える。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param relativePath worktree 直下からのパス。
   * @param ignoringIndex 真なら、追跡しているパスも、無視の決まりに当てる(`--no-index`)。既定は、追跡しているパスを無視しない。
   * @returns 無視するなら true。git が失敗したときは例外を投げる。
   */
  isIgnored(
    path: string,
    relativePath: string,
    ignoringIndex?: boolean,
  ): Promise<boolean>;
  /**
   * コミットから今の作業ツリーまでの差分を、patch のファイルに書く。
   *
   * コミットしたもの、コミットしていない変更、無視していない新しいファイルを含める。
   * worktree を消す前に、作業を残すために使う。worktree の中は変えない。
   *
   * @param path worktree のフォルダの絶対パス。
   * @param sha 比べる元のコミット。
   * @param file 書く patch のファイルの絶対パス。フォルダがなければ作る。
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
   * @returns 差分の項目。パスの名前の順。SHA の形でなければ、例外を投げる。
   */
  treeDiff(
    fullName: string,
    from: string,
    to: string,
  ): Promise<readonly TreeDiffEntry[]>;
  /**
   * 複製で、2つのコミットの差分を、unified diff の文で返す。作業のフォルダは使わない。
   *
   * PR のレビューのエージェントに、GitHub に問い合わせずに、PR の差分を返すために使う。
   * 形は、`gh pr diff` と同じく、`a/` と `b/` の接頭辞を付けた git の差分である。
   * 名前の変更は追わない(`treeDiff` と同じファイルの並びにするため)。バイナリのファイルは、中身を書かない。
   * textconv と外部の差分コマンドは使わない。サブモジュールの変更を隠させず、replace ref も効かせない(`treeDiff` と同じ)。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param from 比べる元のコミット。
   * @param to 比べる先のコミット。
   * @returns 差分の文。変わったファイルがなければ空。SHA の形でなければ、例外を投げる。
   */
  textDiff(fullName: string, from: string, to: string): Promise<string>;
  /**
   * 複製で、2つのコミットの、指したパスの差分を、ファイルの全体を文脈にした unified diff の文で返す。
   *
   * 変わっていない行も、空白の印を付けて、すべて含める。ほかは `textDiff` と同じである(名前の変更を追わず、属性と textconv で隠させない)。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param from 比べる元のコミット。
   * @param to 比べる先のコミット。
   * @param paths リポジトリ直下からのパス。pathspec の記号は、文字として読む。空なら、git を動かさず、空の文を返す。
   * @param maxBytes 読む差分の大きさの上限(バイト)。
   * @returns 差分の文。上限を超えれば undefined。SHA の形でなければ、例外を投げる。
   */
  fullContextDiff(
    fullName: string,
    from: string,
    to: string,
    paths: readonly string[],
    maxBytes: number,
  ): Promise<string | undefined>;
  /**
   * 複製で、2つのコミットの差分を、レビューのエージェントに読ませる形で、ファイルに書く。作業のフォルダは使わない。
   *
   * 書くのは、`textDiff` の文の、描いても見えない文字を、印に置き換えたものである(`showHiddenCharacters`)。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param from 比べる元のコミット。
   * @param to 比べる先のコミット。
   * @param file 書くファイルの絶対パス。フォルダがなければ作る。
   * @returns 置き換える前の文。`textDiff` と同じである。
   */
  writeTextDiff(
    fullName: string,
    from: string,
    to: string,
    file: string,
  ): Promise<string>;
  /**
   * 複製で、コミットの最初の親を返す。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param commit コミットの SHA。複製にあること。
   * @returns 最初の親の SHA。親のないコミットなら null。SHA の形でないか、複製にないコミットなら、例外を投げる。
   */
  firstParent(fullName: string, commit: string): Promise<string | null>;
  /**
   * 複製から、コミットの木のすべてのシンボリックリンクを返す。リンク先は返さない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @returns リンクのパス。木の順。SHA の形でなければ、例外を投げる。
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
   * @param options `keepBom` が真なら、先頭の BOM を残す。見えない文字を人に見せるときに使う。
   * @returns 読んだ結果。
   */
  readBlob(
    fullName: string,
    oid: string,
    maxBytes: number,
    options?: { readonly keepBom: boolean },
  ): Promise<BlobRead>;
  /**
   * 複製から、コミットの木の1つのパスを、種類を確かめて読む。
   *
   * 木の項目の mode を見て、普通のファイルだけを読む。シンボリックリンクは、リンク先の文を中身として読まない。
   * 大きさは、バイト数で、読む前に確かめる。
   * ないパスは `absent`。git が失敗したときは、ないことと取り違えないよう、投げる。
   * `readFile` と違い、複製の replace ref は効かせず、本物のオブジェクトを読む。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読む時点のコミット。
   * @param path リポジトリ直下からのパス。
   * @param maxBytes 読む大きさの上限(バイト)。超えれば中身を読まない。
   * @returns 読んだ結果。SHA の形でなければ、例外を投げる。
   */
  readTreeFile(
    fullName: string,
    sha: string,
    path: string,
    maxBytes: number,
  ): Promise<TreeFileRead>;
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
  /**
   * PR の先頭(`head`)と既定のブランチの先頭(`target`)を、git の自動のマージで合わせてみる。
   *
   * 作業のフォルダも、ブランチも、複製の参照も変えない。
   * `isAncestor` と同じく、複製のオブジェクトだけを借りる、参照のない一時のリポジトリで動かす(`git merge-tree --write-tree`)。
   * 複製の設定と属性、利用者の設定は読まない。マージの設定は、ファクトリーが固定する(衝突の印の書き方など)。
   * 一時のリポジトリは bare で、属性を読む元(作業ツリー、`info/attributes`)がないので、マージされる木の `.gitattributes` も、今の git は読まない。
   * その振る舞いは、git の版で変わりうる。呼ぶ側は、属性に頼らない(印の長さや、ドライバを仮定しない)。
   * 衝突の印の名前は、`head` と `target` の SHA である。ブランチの名前ではない。
   * マージの結果の木のオブジェクトは、複製に書く。一時のリポジトリは、終わったら消す。
   * 合わせたコミット(`mergeCommit`)は、決まった題、決まった作者、決まった日時で作る。同じ入力なら、同じ SHA になる。
   * 複製が他のリポジトリのオブジェクトを借りていれば、書かずに例外を投げる。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param head PR のブランチの先頭の SHA。複製にあること。
   * @param target 既定のブランチの先頭の SHA。複製にあること。
   * @returns 合わせた結果。解消させられない衝突は、例外でなく `unsupported` で返す。
   *   SHA の形でない引数、複製にないコミット、共通の祖先のない履歴、git が 0 と 1 以外で終わったとき(版が古いときを含む)は、例外を投げる。
   */
  mergeForResolution(
    fullName: string,
    head: string,
    target: string,
  ): Promise<MergeForResolution>;
  /**
   * 検証を通った作業の木で、PR に push する、きれいなマージのコミットを作る。
   *
   * 木は `input.head` のコミットの木、親は `input.previousHead` と `input.target` の順にする。
   * 題は、`Merge branch '<既定のブランチ>' into <ブランチ>` に決まっている。
   * 題の後に、空の行を置いて、署名(`input.signature`)をそのまま書く。
   * 作者とコミッターは、`input.author` である。値は、呼ぶ側が先に `readIdentity` で読んで確かめる。ここでも、形を確かめ直す。
   * 日時は `input.at` である。同じ入力なら同じ SHA になる。やり直しても、同じコミットが残る。
   * 作ったコミットの木が、`input.head` の木と等しいことを確かめてから返す。
   * コミットは複製に書くだけで、参照は作らず、push もしない。複製が他のリポジトリのオブジェクトを借りていれば、書かずに例外を投げる。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param input マージのコミットの材料。
   * @returns マージのコミットの SHA。
   *   SHA の形でない引数、ブランチの名前に使えない文字、複製にないコミット、作者の値が受けない形のとき、
   *   日時が正しくないとき、木が合わないときは、例外を投げる。
   */
  sealMerge(fullName: string, input: SealMergeInput): Promise<string>;
  /**
   * コミットの作者にする、利用者自身の git の名前とメールアドレスを読む。マージのコミットと、拡張リポジトリのテンプレートのコミットに使う。
   *
   * 利用者の設定(`git config --global`)の `user.name` と `user.email` だけを読む。複製の設定と、設定が取り込んだ別のファイル(`includeIf` など)は読まない。
   * 設定のファイルは、エージェントも書けるので、エージェントを起こす前に読み、その値を持ち回る。
   * 値は、受ける形(`parseGitIdentity`)に収まるものだけを返す。
   *
   * @returns 名前とメールアドレス。どちらかがないか、受けない形なら例外を投げる。
   */
  readIdentity(): Promise<GitIdentity>;
  /**
   * コミットの生のオブジェクト(`git cat-file commit` の出力)を読む。
   *
   * 作者、コミッター、題、ほかのヘッダーを含む。複製の参照を通さず、SHA だけで指す。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param sha 読むコミット。複製にあること。
   * @returns 生のオブジェクトの文字列。SHA の形でない引数、複製にないコミットは、例外を投げる。
   */
  readCommitObject(fullName: string, sha: string): Promise<string>;
  /**
   * コミットの木のうち、ファクトリーが自動のマージに書いた衝突の印の行を持つファイルのパスを返す。
   *
   * 衝突の印の行は、`mergeForResolution` が書く、2つの側の名前を SHA にした行である。
   * `<<<<<<< <ours>` と `>>>>>>> <theirs>` の行を探す。名前の後ろに、`:<パス>`(名前の変更を伴う衝突)や、
   * 改行コードの `\r` が続く行も数える。SHA は、決まった長さの16進だけを受ける。
   * 真ん中の `=======` は探さない。Markdown の見出しの下線など、ふつうの行と区別できないため。
   * 木の全体を探すので、衝突したファイルから別のファイルへ移された印も、見つける。
   * 探すのは、複製のオブジェクトだけを借りる、参照のない一時のリポジトリで、SHA だけで指すコミットの木である。
   * パスを `git grep` の引数に渡さない。属性とフィルタ、テキストへの変換、サブモジュールの中は見ない。
   * バイナリのファイルも、テキストとして探す。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param commit 探すコミットの SHA。検証を通した先頭。複製にあること。
   * @param ours 1つ目の側の SHA。`mergeForResolution` に渡した `head`。
   * @param theirs 2つ目の側の SHA。`mergeForResolution` に渡した `target`。
   * @returns 印の行を持つファイルのパス。git が並べる、パスの順。なければ空。
   *   SHA の形でない引数、複製にないコミット、git が 0 と 1 以外で終わったときは、例外を投げる。
   */
  conflictMarkerPaths(
    fullName: string,
    commit: string,
    ours: string,
    theirs: string,
  ): Promise<readonly string[]>;
  /**
   * 複製で、コミットの木の全体から、名前を使っている行を探す。作業のフォルダは使わない。
   *
   * 名前と同じ綴りの語を探すだけで、同じものを指しているかは見ない。宣言の行も、コメントの中も入る。
   * バイナリのファイルと、サブモジュールの中は見ない。
   *
   * @param fullName GitHub の `owner/name`。先に `sync` してあること。
   * @param commit 探すコミットの SHA。複製にあること。
   * @param names 探す名前。空なら、探さずに空を返す。
   * @returns 使っている場所。git が並べる、パスと行の順。同じ行の同じ名前は1つにする。なければ空。
   *   SHA の形でない引数、複製にないコミット、git が 0 と 1 以外で終わったとき、一致が多すぎて出力が上限を超えたときは、例外を投げる。
   */
  nameUses(
    fullName: string,
    commit: string,
    names: readonly string[],
  ): Promise<readonly NameUse[]>;
  /**
   * 衝突の解消に使う `git merge-tree --write-tree` が、サーバーの git で使えるか(2.38 以上か)を答える。
   *
   * @returns 使えれば true。git の版を読めなければ例外を投げる。
   */
  supportsMergeResolution(): Promise<boolean>;
}
