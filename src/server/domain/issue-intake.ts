import type { GithubActor } from "@/server/domain/github-comment";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  effectiveIssueLabelPrefix,
  issueLabelName,
} from "@/server/domain/issue-label";
import type { LabeledProduct } from "@/server/domain/issue-label";
import { isSameRepository } from "@/server/domain/repository-identity";
import {
  stripHiddenHtml,
  stripInvisibleCharacters,
} from "@/server/domain/untrusted-text";
import type { FieldError } from "@/server/domain/validation";
import {
  DEFAULT_WORK_ITEM_KIND,
  type WorkItemKind,
} from "@/server/domain/work-item";

/**
 * Issue から足した、終わっていない作業項目の数の上限の既定。設定で変えられる(`count-limits.ts`)。
 *
 * 失敗した項目は確認待ちに数えられないので、人の確認が追いつかない歯止めが効かない。
 * 積んだ数だけ、実行ごとの時間と金額の上限が使われるので、この数で入口の側から抑える。
 * 上限に達している間は、Issue を断らず、見送る。次の回に、また足せるか確かめる。
 * 変えられるのは、画面からだけである。ラベルを付けた人は、上限を外せない。
 */
export const ISSUE_OPEN_ITEM_LIMIT = 20;

/**
 * ラベルを付ける直前の、ほかの人の編集を疑う時間(ミリ秒)。
 *
 * ほかの人が編集した直後に、ラベルを付けた人は、まだ編集を読んでいないかもしれない。
 * 画面を開いたまま、直前の編集に気づかずに付けることもある。
 * この間に、ほかの人が本文かタイトルを変えていたら、足さない。ラベルを付け直せば、確かめ直す。
 * これより前の編集は、読んだものとして扱う。読んでいなかった場合は、防げない。
 * 設定にはしない。ラベルを付ける人が、確かめを外せないようにするため。
 */
export const ISSUE_SETTLE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Issue を作業項目にしなかった理由。`github_issues.decline_reason` に、この値で書く。
 *
 * - `label_missing`: 読んだ Issue に、探したラベルが付いていなかった
 * - `unverifiable`: 確かめに要る情報が、読めなかったか、足りなかった
 *   - ラベルを付けた人が分からない、付けた出来事がない、編集の履歴を読み切れていない、Issue の形が読めない
 *   - 書かれた本文を使えない Issue(`issueTextFor`)で、描いた本文がない
   - 付けた後に、ラベルの名前や色や説明を変えた(ラベルの出来事が、今のラベルを指すとは限らない)
 * - `labeled_by_other`: ラベルを付けたのが、ログインしているユーザーではない
 * - `edited_by_other`: ラベルを付けた後に、ほかの人が本文を編集した
 * - `edited_just_before`: ラベルを付ける直前(`ISSUE_SETTLE_WINDOW_MS` 以内)に、ほかの人が本文を編集した
 * - `retitled_by_other`: ラベルを付けた後に、ほかの人がタイトルを変えた
 * - `retitled_just_before`: ラベルを付ける直前に、ほかの人がタイトルを変えた
 * - `title_empty`: 見えない文字を除いたタイトルが空である
 * - `title_too_long`: タイトルが長すぎる
 * - `body_too_long`: 本文が長すぎる
 */
const ISSUE_DECLINE_REASONS = [
  "label_missing",
  "unverifiable",
  "labeled_by_other",
  "edited_by_other",
  "edited_just_before",
  "retitled_by_other",
  "retitled_just_before",
  "title_empty",
  "title_too_long",
  "body_too_long",
] as const;

export type IssueDeclineReason = (typeof ISSUE_DECLINE_REASONS)[number];

/**
 * 値が `IssueDeclineReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isIssueDeclineReason(
  value: string,
): value is IssueDeclineReason {
  return isOneOf(ISSUE_DECLINE_REASONS, value);
}

/** ファクトリーが決めた、Issue の扱い。`added` は作業項目にした、`declined` は断った。 */
const ISSUE_DISPOSITIONS = ["added", "declined"] as const;

export type IssueDisposition = (typeof ISSUE_DISPOSITIONS)[number];

/**
 * 値が `IssueDisposition` かを答える。DB の扱いの列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isIssueDisposition(value: string): value is IssueDisposition {
  return isOneOf(ISSUE_DISPOSITIONS, value);
}

/**
 * Issue の出来事のうち、確かめに使う2つ。古い順に並べる。
 *
 * `actor` が null なのは、GitHub が行為者を返さなかったこと(消えたユーザーなど)である。
 */
export type IssueEvent =
  | {
      readonly kind: "labeled";
      readonly label: string;
      readonly at: Date;
      readonly actor: GithubActor | null;
      /** ラベルを最後に変えた時刻。名前、色、説明を変えると進む。消したラベルは、出来事の時刻にする。 */
      readonly labelUpdatedAt: Date;
    }
  | {
      readonly kind: "retitled";
      readonly at: Date;
      readonly actor: GithubActor | null;
    };

/** 本文の編集の記録1件。`at` は、編集の時刻と記録の時刻の遅いほう。 */
export type IssueEdit = {
  readonly at: Date;
  /** 編集した人。GitHub が返さなければ null。 */
  readonly editor: GithubActor | null;
};

/** GitHub から読めた Issue。確かめと足す作業項目に要る値を、1回の問い合わせの答えのまま持つ。 */
export type GithubIssue = {
  readonly readable: true;
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly body: string;
  /**
   * GitHub が本文を描いた HTML(`bodyHTML`)。本文と同じ答えで読む。
   * 読まなかったときは null。描いて何も見えない本文(コメントだけの本文など)は、空の文字列。
   */
  readonly bodyHtml: string | null;
  /** Issue を書いた人。GitHub が返さなければ null。 */
  readonly author: GithubActor | null;
  /** Issue に付いているラベルの名前。 */
  readonly labels: readonly string[];
  /** ラベルを付けた出来事と、タイトルを変えた出来事。古い順に並べる。 */
  readonly events: readonly IssueEvent[];
  /** 読んだ出来事より前に、読んでいない出来事があるとき true。出来事は、新しいほうの100件だけを読む。 */
  readonly eventsTruncated: boolean;
  /** 本文の編集の記録。新しい順に並べる。 */
  readonly edits: readonly IssueEdit[];
  /** 本文の編集の記録の、GitHub が数えた総数。 */
  readonly editsTotal: number;
  /**
   * Issue が持つ、本文の最後の編集。編集がなければ null。
   *
   * 編集の記録とは別に読む。記録から編集が漏れても、見落とさないための、2つ目の確かめである。
   */
  readonly lastEdit: IssueEdit | null;
};

/** 形が読めなかった Issue。足さず、確かめられないものとして断る。 */
export type UnreadableIssue = {
  readonly readable: false;
  readonly id: string;
  readonly number: number;
  readonly url: string;
};

/** ラベルを付けた出来事。`kind` が `labeled` のもの。 */
export type LabeledEvent = Extract<IssueEvent, { readonly kind: "labeled" }>;

/** ラベルと出来事を持つもの。Issue も PR も、これを満たす。ラベルを付けた人の確かめと、行き先の決め方が、共通である。 */
export type LabeledSubject = {
  /** 付いているラベルの名前。 */
  readonly labels: readonly string[];
  /** ラベルを付けた出来事を含む出来事。古い順に並べる。 */
  readonly events: readonly IssueEvent[];
};

function sameLabel(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// 不具合の Issue に付けるラベル。GitHub が、新しいリポジトリに初めから作る名前である。
const BUG_LABEL = "bug";

/**
 * Issue から足す作業項目の種別を決める。
 *
 * 不具合にするのは、後から見つかった不具合を、原因の項目に結べるようにするため。結べるのは、種別が不具合の項目だけである。
 * ラベルを付けた人は確かめない。種別は、項目の扱いを広げず、詳細の画面で変えられるため。
 *
 * @param issue Issue に付いているラベル。
 * @returns `bug` のラベルがあれば不具合。なければ、省いたときの種別。
 */
export function issueKindOf(issue: Pick<GithubIssue, "labels">): WorkItemKind {
  return issue.labels.some((name) => sameLabel(name, BUG_LABEL))
    ? "bug"
    : DEFAULT_WORK_ITEM_KIND;
}

/**
 * 探すラベルを、一番新しく付けた出来事を返す。
 *
 * ラベルの名前は、大文字と小文字を区別せずに比べる(GitHub と同じ)。
 * ラベルを外した出来事は、読まない。今ラベルが付いているかは、Issue のラベルで確かめる。
 *
 * @param subject 読めた Issue か PR。
 * @param label 探すラベルの名前。
 * @returns 一番新しい出来事。なければ undefined。
 */
export function newestLabeledEvent(
  subject: Pick<LabeledSubject, "events">,
  label: string,
): LabeledEvent | undefined {
  return subject.events
    .filter(
      (event): event is LabeledEvent =>
        event.kind === "labeled" && sameLabel(event.label, label),
    )
    .reduce<LabeledEvent | undefined>(
      (newest, event) =>
        newest === undefined || event.at.getTime() >= newest.at.getTime()
          ? event
          : newest,
      undefined,
    );
}

/**
 * Issue を足してよいかの答え。`labeledAt` は、確かめたラベルの出来事の時刻で、見つからなければ null。
 *
 * 信頼しないときの `byViewer` は、確かめたラベルの出来事が読めて、付けたのがログインしているユーザーで、そのラベルが付けた後に変わっていないこと。
 * ラベルを付けた本人が断られたことを、Issue に知らせるかどうかを決めるのに使う(`declineNoticeText`)。
 * ほかの人が付けたラベルと、付けた人が分からないラベルには、答えない。
 */
export type IssueTrust = LabelTrust<
  Extract<
    IssueDeclineReason,
    | "label_missing"
    | "unverifiable"
    | "labeled_by_other"
    | "edited_by_other"
    | "edited_just_before"
    | "retitled_by_other"
    | "retitled_just_before"
  >
>;

/** ラベルを付けた人を信頼してよいかの答え。`R` は、信頼しない理由の種類。Issue と PR が、理由の種類だけを違えて使う。 */
export type LabelTrust<R extends string> =
  | { readonly trusted: true; readonly labeledAt: Date }
  | {
      readonly trusted: false;
      readonly reason: R;
      readonly labeledAt: Date | null;
      readonly byViewer: boolean;
    };

/**
 * 行為者が、ログインしているユーザーかを答える。
 *
 * Bot、アプリ、組織、行為者がないもの(消えたユーザーなど)は、ユーザーではない。
 *
 * @param actor 出来事の行為者。GitHub が返さなければ null。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 */
export function isViewer(actor: GithubActor | null, viewerId: string): boolean {
  return actor?.kind === "user" && actor.id === viewerId;
}

/**
 * Issue の文を、ラベルを付けた人が読んだままの文として、信頼してよいかを決める。
 *
 * ラベルを付けた人は、描画された Issue を見て、足すと決めた人である。次の条件を、すべて満たすときだけ信頼する。
 * 1. Issue に、探すラベルが付いている。問い合わせの絞り込みは信じず、答えを確かめ直す
 * 2. 探すラベルを付けた出来事の後に、そのラベルの名前、色、説明が変わっていない。変わっていれば、出来事が指すラベルが、付けたときと同じとは限らない
 * 3. 探すラベルを一番新しく付けたのが、ログインしているユーザーである。Bot、アプリ、ほかのユーザー、行為者がない出来事は信頼しない
 * 4. ラベルを付けた後と、付ける直前(`ISSUE_SETTLE_WINDOW_MS` 以内)に、ログインしているユーザー以外が、本文を編集していない。編集した人が分からなければ、ほかの人とみなす
 * 5. ラベルを付けた後と、付ける直前に、ログインしているユーザー以外が、タイトルを変えていない。タイトルの変更は、本文の編集の記録には入らないため、別に確かめる
 * 本文の編集は、編集の記録(`edits`)と、Issue が持つ最後の編集(`lastEdit`)の、両方で確かめる。
 * 編集の記録と、出来事が、読み切れていなくて、確かめに要る部分が欠けているときは、信頼しない。
 * 出来事は、読んだ一番古いものが、直前の範囲の始まりより前でなければ、その先にタイトルの変更が隠れているかもしれない。
 * 100件のラベルの付け外しで、タイトルの変更を、読む範囲の外へ押し出せるため。
 * 時刻は、ラベルを付けた時刻と同じものも「後」に、直前の範囲の端と同じものも「直前」に数える。同じ時刻の前後は、GitHub の時刻の細かさでは分からないため。
 *
 * @param issue 読めた Issue。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 * @param label 探すラベルの名前。
 * @returns 信頼するなら、確かめたラベルの出来事の時刻を。しないなら、理由を返す。
 */
export function judgeIssueTrust(
  issue: GithubIssue,
  viewerId: string,
  label: string,
): IssueTrust {
  if (!issue.labels.some((name) => sameLabel(name, label))) {
    return {
      trusted: false,
      reason: "label_missing",
      labeledAt: null,
      byViewer: false,
    };
  }
  const labeled = newestLabeledEvent(issue, label);
  // ラベルを付けた出来事は、読んだ出来事の中で一番新しいものから探す。見つからなければ、それより古いか、出来事がない。
  if (labeled === undefined) {
    return {
      trusted: false,
      reason: "unverifiable",
      labeledAt: null,
      byViewer: false,
    };
  }
  const labeledAt = labeled.at;
  // 出来事は、今のラベルを指す。ラベルを付けた後に変えたなら、付けたときのラベルと同じとは限らない。
  if (labeled.labelUpdatedAt.getTime() > labeledAt.getTime()) {
    return {
      trusted: false,
      reason: "unverifiable",
      labeledAt,
      // 出来事は、付けたときのラベルを指すとは限らない。本人が付けたラベルとは言えないので、知らせの対象にしない。
      byViewer: false,
    };
  }
  if (labeled.actor === null) {
    return {
      trusted: false,
      reason: "unverifiable",
      labeledAt,
      byViewer: false,
    };
  }
  if (!isViewer(labeled.actor, viewerId)) {
    return {
      trusted: false,
      reason: "labeled_by_other",
      labeledAt,
      byViewer: false,
    };
  }
  const since = labeledAt.getTime();
  const windowStart = since - ISSUE_SETTLE_WINDOW_MS;
  const byOther = (change: { actor: GithubActor | null }) =>
    !isViewer(change.actor, viewerId);
  // 本文の編集。記録に加えて、Issue が持つ最後の編集も見る。記録から漏れた編集を、見落とさないため。
  const edits = [
    ...issue.edits,
    ...(issue.lastEdit === null ? [] : [issue.lastEdit]),
  ].map((edit) => ({ at: edit.at.getTime(), actor: edit.editor }));
  // 後から編集した人を、先に探す。見つかれば、記録が読み切れているかによらず、信頼しない。
  if (edits.some((edit) => edit.at >= since && byOther(edit))) {
    return {
      trusted: false,
      reason: "edited_by_other",
      labeledAt,
      byViewer: true,
    };
  }
  if (edits.some((edit) => edit.at >= windowStart && byOther(edit))) {
    return {
      trusted: false,
      reason: "edited_just_before",
      labeledAt,
      byViewer: true,
    };
  }
  // 読んだ記録のうち一番古いものが、直前の範囲より前なら、その先に、確かめる範囲の編集はない。
  // 記録の数が、総数に足りないだけでは、確かめられないとはしない。
  const oldestEdit = issue.edits.reduce<number | undefined>(
    (oldest, edit) =>
      oldest === undefined || edit.at.getTime() < oldest
        ? edit.at.getTime()
        : oldest,
    undefined,
  );
  const editsReachBack = oldestEdit !== undefined && oldestEdit < windowStart;
  if (issue.edits.length < issue.editsTotal && !editsReachBack) {
    return {
      trusted: false,
      reason: "unverifiable",
      labeledAt,
      byViewer: true,
    };
  }
  const retitles = issue.events
    .filter((event) => event.kind === "retitled")
    .map((event) => ({ at: event.at.getTime(), actor: event.actor }));
  if (retitles.some((retitle) => retitle.at >= since && byOther(retitle))) {
    return {
      trusted: false,
      reason: "retitled_by_other",
      labeledAt,
      byViewer: true,
    };
  }
  if (
    retitles.some((retitle) => retitle.at >= windowStart && byOther(retitle))
  ) {
    return {
      trusted: false,
      reason: "retitled_just_before",
      labeledAt,
      byViewer: true,
    };
  }
  // 読んでいない古い出来事があるときは、読んだ一番古い出来事が、直前の範囲より前まで届いていなければ、確かめられない。
  const oldestEvent = Math.min(
    ...issue.events.map((event) => event.at.getTime()),
  );
  if (issue.eventsTruncated && oldestEvent >= windowStart) {
    return {
      trusted: false,
      reason: "unverifiable",
      labeledAt,
      byViewer: true,
    };
  }
  return { trusted: true, labeledAt };
}

/**
 * Issue の記録を読み直して、もう一度確かめるかを決める。
 *
 * - 記録がなければ、確かめる
 * - 作業項目にした Issue は、確かめない。ラベルを外して付け直しても、作業項目を消しても、二度と足さない
 * - 断った Issue は、ラベルを付け直したときだけ、確かめ直す。今のラベルの出来事が、記録した時刻より新しいときである
 *   - 記録した時刻が分からないときは、出来事が読めれば確かめ直す
 *   - 今のラベルの出来事が読めないときは、確かめ直さない
 *
 * @param record 記録した Issue の扱い。記録がなければ undefined。
 * @param newestLabeledAt 今のラベルを、一番新しく付けた時刻。読めなければ null。
 */
export function shouldJudgeIssue(
  record:
    | {
        readonly disposition: IssueDisposition;
        readonly labeledAt: Date | null;
      }
    | undefined,
  newestLabeledAt: Date | null,
): boolean {
  if (record === undefined) return true;
  if (record.disposition === "added") return false;
  if (newestLabeledAt === null) return false;
  return (
    record.labeledAt === null ||
    newestLabeledAt.getTime() > record.labeledAt.getTime()
  );
}

// 閉じていない構文のために、本文の末尾まで除いたとき、本文の末尾に、段落として足す一文。
// 読む人にもエージェントにも、本文が途中で終わっていることが見えるようにする。
const CUT_NOTICE =
  "（ここから後ろは描かれない文として除きました。元の Issue を確かめてください。）";

/** 読む人が見た文に整えた、Issue のタイトルと本文。 */
export type CleanedIssueText = {
  readonly title: string;
  readonly body: string;
};

/**
 * Issue のタイトルと本文から、読む人に見えなかった文を除く。
 *
 * ラベルを付けた人は、描画された Issue を見た。描画で見えない文は、その人が読んでいない文である。
 * 見えない文字(`stripInvisibleCharacters`)を、タイトルと本文から除く。
 * 本文からは、描画されない HTML(コメントなど。`stripHiddenHtml`)も除く。タイトルは、これらを描画しないので、その形の文も、そのまま残す。
 * 見えない文字を、先に除く。文字を挟んで、コメントの開きを偽る書き方も、コメントとして除くため。
 * 閉じていない構文のために、本文を末尾まで除いたときは、本文の末尾に、そのことを書いた一文を、段落として足す。
 * 足した一文も、本文の長さに数える。作業項目の決まりは、足した後の本文で確かめる。
 * タイトルの改行とタブは、空白にする。
 * このほかに、GitHub の描画で見えなくなる書き方(リンクの参照定義など)は除かない。
 * そのため、本文をこの整え方で使うのは、ログインしているユーザーだけが本文を書いた Issue に限る(`issueTextFor`)。
 *
 * @param issue 読めた Issue。
 */
export function cleanIssueText(
  issue: Pick<GithubIssue, "title" | "body">,
): CleanedIssueText {
  const body = stripHiddenHtml(stripInvisibleCharacters(issue.body));
  const head = body.text.trimEnd();
  return {
    title: cleanTitle(issue.title),
    body: body.cutToEnd
      ? head === ""
        ? CUT_NOTICE
        : `${head}\n\n${CUT_NOTICE}`
      : body.text,
  };
}

function cleanTitle(title: string): string {
  return stripInvisibleCharacters(title).replaceAll(/[\n\t]/g, " ");
}

// 本文が、ログインしているユーザーだけが書いた文か。
// 書いた人と、本文を編集したすべての人が、そのユーザーで、編集の記録を読み切れているとき。
// 編集があるのに記録が1件もないときは、記録を読めたとはしない。
function isWrittenOnlyBy(issue: GithubIssue, viewerId: string): boolean {
  return (
    isViewer(issue.author, viewerId) &&
    issue.edits.length >= issue.editsTotal &&
    (issue.lastEdit === null || issue.edits.length > 0) &&
    [
      ...issue.edits,
      ...(issue.lastEdit === null ? [] : [issue.lastEdit]),
    ].every((edit) => isViewer(edit.editor, viewerId))
  );
}

/**
 * 作業項目にする、Issue のタイトルと説明の文を決める。
 *
 * ラベルを付けた人が読んだのは、GitHub が描いた Issue である。Markdown には、描くと見えない文を書く方法が多いので、
 * ほかの人が書いた本文は、GitHub の描画を正とする。
 * - 本文を書いたのがログインしているユーザーだけのとき(`isWrittenOnlyBy`)は、書かれた本文を整えて使う(`cleanIssueText`)
 * - それ以外(書いた人がほかの人か分からない、ほかの人が一度でも編集した、編集の記録を読み切れていない)は、
 *   描いた HTML の見える文を使う。書かれた本文は使わない
 *
 * タイトルは、どちらでも同じに整える。
 *
 * @param issue 読めた Issue。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 * @param markdownOfRendered 描いた HTML を、見える文だけの Markdown にする関数。
 * @returns タイトルと説明。描いた本文が要るのに読んでいなくて、書かれた本文が空でないときは null。
 */
export function issueTextFor(
  issue: GithubIssue,
  viewerId: string,
  markdownOfRendered: (html: string) => string,
): CleanedIssueText | null {
  if (isWrittenOnlyBy(issue, viewerId)) return cleanIssueText(issue);
  const { bodyHtml } = issue;
  if (bodyHtml === null && issue.body.trim() !== "") return null;
  return {
    title: cleanTitle(issue.title),
    body:
      bodyHtml === null
        ? ""
        : stripInvisibleCharacters(markdownOfRendered(bodyHtml)),
  };
}

/**
 * 作業項目にする入力の誤りを、Issue を断る理由に変える。
 *
 * @param errors 作業項目の入力の確かめが返した理由。
 * @returns 理由。Issue の文に由来しない誤り(プロダクトとリポジトリ)だけなら undefined。
 */
export function declineReasonOfErrors(
  errors: readonly FieldError[],
): IssueDeclineReason | undefined {
  for (const error of errors) {
    if (error.field === "title") {
      return error.code === "required" ? "title_empty" : "title_too_long";
    }
    if (error.field === "description") return "body_too_long";
  }
  return undefined;
}

/** Issue のあるリポジトリを登録している、プロダクトの1つ。`repository` は、そのプロダクトが登録した正式な表記。 */
type IssueTarget = {
  readonly productId: string;
  readonly repository: string;
};

/** 1つのリポジトリで使うラベルの1つと、そのラベルを使うプロダクト。`targets` は、1つ以上ある。 */
type IssueLabelRoute = {
  /** 探すラベルの名前。 */
  readonly label: string;
  readonly targets: readonly IssueTarget[];
};

/**
 * 1つのリポジトリについて、読むラベルと、行き先になるプロダクト。
 *
 * ラベルごとに1回ずつ読み、Issue は ID でまとめて、1つずつ決める。
 * 同じ Issue に、複数のラベルが付いていることがあるため。
 */
export type IssueRoute = {
  /** 問い合わせる、リポジトリの正式な表記。同じリポジトリを登録したプロダクトのうち、一番早く作ったプロダクトの表記。 */
  readonly repository: string;
  /** 登録した GitHub の ID。登録したプロダクトのうち、ID を持つ最初のものの値。どれも持たなければ null。 */
  readonly githubId: string | null;
  /** 読むラベル。1つ以上ある。 */
  readonly labels: readonly IssueLabelRoute[];
};

/**
 * 登録したリポジトリと、使うラベルから、読む組を決める。
 *
 * どのプロダクトにも登録していないリポジトリは、組に入らない。読まないため。
 * 同じリポジトリを登録したプロダクトは、1つの組にまとめる。ラベルは、組の中で、大文字と小文字を区別せずにまとめる。
 * 同じリポジトリを、同じ使うラベルで登録したプロダクトは、1つのラベルの行き先にまとめる。
 * リポジトリは、登録済みのリポジトリの見分け方(`isSameRepository`)で比べる。
 *
 * @param products 生きているプロダクト。作った順に並べる。
 * @param factoryPrefix ファクトリー全体の接頭辞。
 * @returns 読む組を、`products` の順に返す。
 */
export function issueRoutes(
  products: readonly LabeledProduct[],
  factoryPrefix: string,
): IssueRoute[] {
  type MutableRoute = {
    repository: string;
    githubId: string | null;
    labels: { label: string; targets: IssueTarget[] }[];
  };
  const routes: MutableRoute[] = [];
  for (const product of products) {
    const label = issueLabelName(
      effectiveIssueLabelPrefix(product.issueLabelPrefix, factoryPrefix),
    );
    for (const repository of product.repositories) {
      const target = {
        productId: product.id,
        repository: repository.fullName,
      };
      const route = routes.find((candidate) =>
        isSameRepository(
          { fullName: candidate.repository, githubId: candidate.githubId },
          repository,
        ),
      );
      if (route === undefined) {
        routes.push({
          repository: repository.fullName,
          githubId: repository.githubId,
          labels: [{ label, targets: [target] }],
        });
        continue;
      }
      route.githubId ??= repository.githubId;
      const entry = route.labels.find((candidate) =>
        sameLabel(candidate.label, label),
      );
      if (entry === undefined) {
        route.labels.push({ label, targets: [target] });
      } else if (entry.targets.every((t) => t.productId !== product.id)) {
        entry.targets.push(target);
      }
    }
  }
  return routes;
}

/**
 * 足す作業項目の行き先を決める。
 *
 * プロダクトが1つに決まるときは、そのプロダクトと、そのプロダクトが登録した表記のリポジトリにする。
 * 2つ以上のプロダクトに決まるときは、プロダクトを決めず、未定にする。
 * 未定の項目は着手されず、人が選ぶ。リポジトリも決めない。リポジトリはプロダクトのものから選ぶため。
 *
 * @param targets 行き先になりうるプロダクト。
 */
export function placementOfTargets(targets: readonly IssueTarget[]): {
  readonly productId: string | null;
  readonly repository: string | null;
} {
  const [only, ...others] = targets;
  if (only === undefined || others.length > 0) {
    return { productId: null, repository: null };
  }
  return { productId: only.productId, repository: only.repository };
}

/** 組のラベルのうち、Issue に付いているもの。 */
function carriedLabels(
  subject: Pick<LabeledSubject, "labels">,
  route: IssueRoute,
): IssueLabelRoute[] {
  return route.labels.filter((entry) =>
    subject.labels.some((name) => sameLabel(name, entry.label)),
  );
}

function laterOf(a: Date, b: Date): Date {
  return b.getTime() > a.getTime() ? b : a;
}

// 時刻が読めないものは、どの時刻よりも古いとする。
function isNewer(a: Date | null, b: Date | null): boolean {
  return a !== null && (b === null || a.getTime() > b.getTime());
}

/**
 * Issue に付いている、組のラベルを、一番新しく付けた時刻を返す。
 *
 * どのラベルの出来事も、信頼できたかによらずに数える。いずれかのラベルを付け直せば、時刻が進み、確かめ直す(`shouldJudgeIssue`)。
 *
 * @param subject 読めた Issue か PR。
 * @param route 読んだ組。
 * @returns 時刻。出来事が読めなければ null。
 */
export function newestLabelTime(
  subject: LabeledSubject,
  route: IssueRoute,
): Date | null {
  return carriedLabels(subject, route)
    .flatMap((entry) => newestLabeledEvent(subject, entry.label)?.at ?? [])
    .reduce<Date | null>(
      (newest, time) => (newest === null ? time : laterOf(newest, time)),
      null,
    );
}

/**
 * 1回の読み込みで読んだものを、ラベルを付けた時刻の古い順に並べる。
 *
 * 足す順は、着手待ちに並ぶ順になる。
 * GitHub は更新の新しい順に答えるので、そのまま足すと、後から付けたものが先に並ぶ。
 * 時刻が同じものと、時刻が読めないものは、読んだ順を保つ。時刻が読めないもの(null か不正な日付)は、後ろに回す。
 * 並べる時刻は、使うラベルのうち、一番新しく付けた時刻である。信頼しない人が付けたラベルの時刻も数える。
 * 足すときに記録する時刻(`judgeIssue` の `labeledAt`)と同じ時刻で並べるため。
 *
 * @param entries 読んだ順の並び。
 * @param timeOf ラベルを付けた時刻(`newestLabelTime`)。読めなければ null。
 * @returns 並べ替えた新しい配列。
 */
export function orderByLabelTime<T>(
  entries: Iterable<T>,
  timeOf: (entry: T) => Date | null,
): T[] {
  return (
    [...entries]
      .map((entry) => {
        const time = timeOf(entry)?.getTime();
        return {
          entry,
          time: time === undefined || Number.isNaN(time) ? Infinity : time,
        };
      })
      // 無限大どうしの引き算は NaN になるので、同じ時刻は先に 0 にする。
      .sort((a, b) => (a.time === b.time ? 0 : a.time - b.time))
      .map(({ entry }) => entry)
  );
}

/**
 * Issue を足してよいかと、足すときの行き先の答え。
 *
 * `labeledAt` は、Issue に付いている、組のすべてのラベルの出来事のうち、一番新しい時刻である。
 * 信頼したかによらずに数える。出来事が読めないときは null。
 * 足すときは、`trustedLabeledAt` を持つ。信頼できたラベル(ログインしているユーザーが付けたもの)だけのうち、一番新しい出来事の時刻である。
 * 足した後の断り(文の決まりに合わない)を本人に知らせるかは、この時刻で決める。ほかの人のラベルの時刻では決めない。
 */
export type IssueVerdict =
  | (Extract<
      LabelVerdict<Extract<IssueTrust, { readonly trusted: false }>["reason"]>,
      { readonly accepted: true }
    > & { readonly trustedLabeledAt: Date })
  | Extract<
      LabelVerdict<Extract<IssueTrust, { readonly trusted: false }>["reason"]>,
      { readonly accepted: false }
    >;

/** 足してよいかと行き先の答え。`R` は、断る理由の種類。Issue と PR が、理由の種類だけを違えて使う。 */
export type LabelVerdict<R extends string> =
  | {
      readonly accepted: true;
      readonly labeledAt: Date;
      readonly productId: string | null;
      readonly repository: string | null;
    }
  | {
      readonly accepted: false;
      readonly reason: R;
      readonly labeledAt: Date | null;
      /** 断る理由を決めたラベルの出来事が、ログインしているユーザーの付けたものか(`LabelTrust`)。 */
      readonly byViewer: boolean;
    };

/**
 * Issue を足してよいかと、行き先を、Issue ごとに決める。
 *
 * Issue に付いている、組のラベルごとに、信頼してよいかを確かめる(`judgeIssueTrust`)。ラベルごとに、一番新しい出来事を確かめる。
 * 信頼できたラベルが1つでもあれば、足す。行き先は、信頼できたラベルを使うプロダクトで決める。
 * - プロダクトが1つなら、そのプロダクトにする
 * - 2つ以上なら、プロダクトを決めず、未定にする
 * 信頼できたラベルがなければ、断る。理由は、一番新しい出来事のラベルのものにする。
 * 別のラベルをほかの人が付けても、あなたが付けたラベルで足せる。ほかの人が付けたラベルは、行き先を決めない。
 *
 * @param issue 読めた Issue。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 * @param route 読んだ組。
 */
export function judgeIssue(
  issue: GithubIssue,
  viewerId: string,
  route: IssueRoute,
): IssueVerdict {
  const trustedTimes: Date[] = [];
  const verdict = judgeByLabels(
    issue,
    route,
    (label) => {
      const trust = judgeIssueTrust(issue, viewerId, label);
      if (trust.trusted) trustedTimes.push(trust.labeledAt);
      return trust;
    },
    "label_missing",
  );
  if (!verdict.accepted) return verdict;
  const trustedLabeledAt = trustedTimes.reduce(laterOf);
  return { ...verdict, trustedLabeledAt };
}

/**
 * Issue か PR を足してよいかと、行き先を、付いている組のラベルごとの確かめから決める。
 *
 * `judgeIssue` の決め方を、確かめの中身から分けたもの。PR も、同じ決め方で、ラベルごとの確かめだけを変えて使う。
 *
 * @param subject 読めた Issue か PR。
 * @param route 読んだ組。
 * @param judgeLabel 1つのラベルを付けた人を、信頼してよいかを決める関数。
 * @param noneCarried 組のラベルが1つも付いていないときに、断る理由。
 */
export function judgeByLabels<R extends string>(
  subject: LabeledSubject,
  route: IssueRoute,
  judgeLabel: (label: string) => LabelTrust<R>,
  noneCarried: R,
): LabelVerdict<R> {
  const judged = carriedLabels(subject, route).map((entry) => ({
    targets: entry.targets,
    trust: judgeLabel(entry.label),
  }));
  const trusted: { targets: readonly IssueTarget[]; labeledAt: Date }[] = [];
  const declined: Extract<LabelTrust<R>, { readonly trusted: false }>[] = [];
  for (const { targets, trust } of judged) {
    if (trust.trusted) trusted.push({ targets, labeledAt: trust.labeledAt });
    else declined.push(trust);
  }
  const [first] = trusted;
  if (first !== undefined) {
    const placement = placementOfTargets([
      ...new Map(
        trusted
          .flatMap(({ targets }) => targets)
          .map((target) => [target.productId, target]),
      ).values(),
    ]);
    const labeledAt = judged
      .flatMap(({ trust }) => trust.labeledAt ?? [])
      .reduce(laterOf, first.labeledAt);
    return { accepted: true, labeledAt, ...placement };
  }
  const labeledAt = newestLabelTime(subject, route);
  // 断った理由は、一番新しい出来事のラベルのもの。同じ時刻か、時刻が読めないときは、先に並ぶラベルのもの。
  const decisive = declined.reduce<(typeof declined)[number] | undefined>(
    (best, candidate) =>
      best === undefined || isNewer(candidate.labeledAt, best.labeledAt)
        ? candidate
        : best,
    undefined,
  );
  return {
    accepted: false,
    reason: decisive?.reason ?? noneCarried,
    labeledAt,
    byViewer: decisive?.byViewer ?? false,
  };
}
