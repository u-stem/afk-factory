import type { GithubActor } from "@/server/domain/github-comment";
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

/**
 * Issue から足した、終わっていない作業項目の数の上限。
 *
 * 失敗した項目は確認待ちに数えられないので、人の確認が追いつかない歯止めが効かない。
 * 積んだ数だけ、実行ごとの時間と金額の上限が使われるので、この数で入口の側から抑える。
 * 上限に達している間は、Issue を断らず、見送る。次の回に、また足せるか確かめる。
 * 設定にはしない。ラベルを付けた人が、上限を外せないようにするため。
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
  return ISSUE_DECLINE_REASONS.some((reason) => reason === value);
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
  return ISSUE_DISPOSITIONS.some((disposition) => disposition === value);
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
  /** Issue に付いているラベルの名前。 */
  readonly labels: readonly string[];
  /** ラベルを付けた出来事と、タイトルを変えた出来事。古い順に並べる。 */
  readonly events: readonly IssueEvent[];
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
type LabeledEvent = Extract<IssueEvent, { readonly kind: "labeled" }>;

function sameLabel(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * 探すラベルを、一番新しく付けた出来事を返す。
 *
 * ラベルの名前は、大文字と小文字を区別せずに比べる(GitHub と同じ)。
 * ラベルを外した出来事は、読まない。今ラベルが付いているかは、Issue のラベルで確かめる。
 *
 * @param issue 読めた Issue。
 * @param label 探すラベルの名前。
 * @returns 一番新しい出来事。なければ undefined。
 */
export function newestLabeledEvent(
  issue: GithubIssue,
  label: string,
): LabeledEvent | undefined {
  return issue.events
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

/** Issue を足してよいかの答え。`labeledAt` は、確かめたラベルの出来事の時刻で、見つからなければ null。 */
export type IssueTrust =
  | { readonly trusted: true; readonly labeledAt: Date }
  | {
      readonly trusted: false;
      readonly reason: Extract<
        IssueDeclineReason,
        | "label_missing"
        | "unverifiable"
        | "labeled_by_other"
        | "edited_by_other"
        | "edited_just_before"
        | "retitled_by_other"
        | "retitled_just_before"
      >;
      readonly labeledAt: Date | null;
    };

function isViewer(actor: GithubActor | null, viewerId: string): boolean {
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
 * 編集の記録が、読み切れていなくて、確かめに要る部分が欠けているときは、信頼しない。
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
    return { trusted: false, reason: "label_missing", labeledAt: null };
  }
  const labeled = newestLabeledEvent(issue, label);
  // ラベルを付けた出来事は、読んだ出来事の中で一番新しいものから探す。見つからなければ、それより古いか、出来事がない。
  if (labeled === undefined) {
    return { trusted: false, reason: "unverifiable", labeledAt: null };
  }
  const labeledAt = labeled.at;
  // 出来事は、今のラベルを指す。ラベルを付けた後に変えたなら、付けたときのラベルと同じとは限らない。
  if (labeled.labelUpdatedAt.getTime() > labeledAt.getTime()) {
    return { trusted: false, reason: "unverifiable", labeledAt };
  }
  if (labeled.actor === null) {
    return { trusted: false, reason: "unverifiable", labeledAt };
  }
  if (!isViewer(labeled.actor, viewerId)) {
    return { trusted: false, reason: "labeled_by_other", labeledAt };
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
    return { trusted: false, reason: "edited_by_other", labeledAt };
  }
  if (edits.some((edit) => edit.at >= windowStart && byOther(edit))) {
    return { trusted: false, reason: "edited_just_before", labeledAt };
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
    return { trusted: false, reason: "unverifiable", labeledAt };
  }
  const retitles = issue.events
    .filter((event) => event.kind === "retitled")
    .map((event) => ({ at: event.at.getTime(), actor: event.actor }));
  if (retitles.some((retitle) => retitle.at >= since && byOther(retitle))) {
    return { trusted: false, reason: "retitled_by_other", labeledAt };
  }
  if (
    retitles.some((retitle) => retitle.at >= windowStart && byOther(retitle))
  ) {
    return { trusted: false, reason: "retitled_just_before", labeledAt };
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
 * タイトルの改行とタブは、空白にする。
 * このほかに、GitHub の描画で見えなくなる書き方(リンクの参照定義など)は除かない。
 *
 * @param issue 読めた Issue。
 */
export function cleanIssueText(
  issue: Pick<GithubIssue, "title" | "body">,
): CleanedIssueText {
  return {
    title: stripInvisibleCharacters(issue.title).replaceAll(/[\n\t]/g, " "),
    body: stripHiddenHtml(stripInvisibleCharacters(issue.body)),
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

/**
 * 1回の問い合わせで読む、リポジトリとラベルの組。
 *
 * `targets` は、足す作業項目の行き先になりうるプロダクトで、1つ以上ある。
 */
export type IssueRoute = {
  /** 問い合わせる、リポジトリの正式な表記。同じリポジトリを登録したプロダクトのうち、一番早く作ったプロダクトの表記。 */
  readonly repository: string;
  readonly githubId: string | null;
  /** 探すラベルの名前。 */
  readonly label: string;
  readonly targets: readonly IssueTarget[];
};

/**
 * 登録したリポジトリと、使うラベルから、読む組を決める。
 *
 * どのプロダクトにも登録していないリポジトリは、組に入らない。読まないため。
 * 同じリポジトリを、同じ使うラベルで登録したプロダクトは、1つの組にまとめる。
 * リポジトリは、登録済みのリポジトリの見分け方(`isSameRepository`)で、ラベルは、大文字と小文字を区別せずに比べる。
 *
 * @param products 生きているプロダクト。作った順に並べる。
 * @param factoryPrefix ファクトリー全体の接頭辞。
 * @returns 読む組を、`products` の順に返す。
 */
export function issueRoutes(
  products: readonly LabeledProduct[],
  factoryPrefix: string,
): IssueRoute[] {
  const routes: { -readonly [K in keyof IssueRoute]: IssueRoute[K] }[] = [];
  for (const product of products) {
    const label = issueLabelName(
      effectiveIssueLabelPrefix(product.issueLabelPrefix, factoryPrefix),
    );
    for (const repository of product.repositories) {
      const target = {
        productId: product.id,
        repository: repository.fullName,
      };
      const route = routes.find(
        (candidate) =>
          sameLabel(candidate.label, label) &&
          isSameRepository(
            { fullName: candidate.repository, githubId: candidate.githubId },
            repository,
          ),
      );
      if (route === undefined) {
        routes.push({
          repository: repository.fullName,
          githubId: repository.githubId,
          label,
          targets: [target],
        });
      } else if (route.targets.every((t) => t.productId !== product.id)) {
        route.targets = [...route.targets, target];
      }
    }
  }
  return routes;
}

/**
 * 足す作業項目の行き先を決める。
 *
 * プロダクトが1つに決まるときは、そのプロダクトと、そのプロダクトが登録した表記のリポジトリにする。
 * 2つ以上のプロダクトが、同じリポジトリを同じラベルで登録しているときは、プロダクトを決めず、未定にする。
 * 未定の項目は着手されず、人が選ぶ。リポジトリも決めない。リポジトリはプロダクトのものから選ぶため。
 *
 * @param route 読んだ組。
 */
export function placementOfRoute(route: IssueRoute): {
  readonly productId: string | null;
  readonly repository: string | null;
} {
  const [only, ...others] = route.targets;
  if (only === undefined || others.length > 0) {
    return { productId: null, repository: null };
  }
  return { productId: only.productId, repository: only.repository };
}
