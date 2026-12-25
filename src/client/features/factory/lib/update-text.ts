import type { Factory } from "@/client/features/factory/api/factory-api";
import type { UpdateOutage } from "@/client/features/factory/lib/update-outage";
import { code, plain, type TextPart } from "@/client/lib/text-parts";
import { formatReleaseTime } from "@/shared/date-format";
import { shortCommit } from "@/shared/version-text";

// 新しいリリースがあるが、更新できないときの、理由の文。
const BLOCKER_SENTENCES = {
  dirty: "チェックアウトにコミットしていない変更があるため、更新できません。",
  diverged: "チェックアウトに独自のコミットがあるため、更新できません。",
} as const;

/** サーバーが答えず、長く戻らないときの文。ファクトリーの知らせも、同じ文を出す。 */
export const OUTAGE_LOST_TEXT =
  "サーバーが答えません。ターミナルで afkctl service status を実行してください。";

/**
 * 更新しているときの文。設定の「版」の行と、ファクトリーの知らせが、同じ文を出す。
 *
 * @param tag 更新先のタグ。分からなければ null。
 */
export function updatingText(tag: string | null): string {
  const target = tag === null ? "" : `${tag} に`;
  return `${target}更新しています。その間、サーバーは止まります。`;
}

// サービスとして動いていないサーバーは、更新を始める口を持たない。
const NOT_SERVICE_REASON =
  "サービスとして動かしていないため、更新を始められません。";

/**
 * 「自動で更新する」のスイッチを、押せない見た目にする理由。
 *
 * サービスとして動いていないサーバーでは、入れても更新を始められない。保存した値は、そのまま見せる。
 *
 * @param update ファクトリーの状態の `update`。
 * @returns 押せない理由の文。押せるときは undefined。
 */
export function autoUpdateUnavailableReason(
  update: Factory["update"],
): string | undefined {
  return update.kind === "not-service" ? NOT_SERVICE_REASON : undefined;
}

/**
 * 「更新の間隔」の選択欄を、選べない見た目にする理由。
 *
 * 間隔は自動の更新だけに効くので、自動の更新を始められないか、切れている間は選べない。
 * 始められない理由を先に見る。入切を替えても、選べるようにならないため。
 *
 * @param update ファクトリーの状態の `update`。
 * @param autoUpdate 「自動で更新する」の、見た目の入切。
 * @returns 選べない理由の文。選べるときは undefined。
 */
export function autoUpdateIntervalUnavailableReason(
  update: Factory["update"],
  autoUpdate: boolean,
): string | undefined {
  return (
    autoUpdateUnavailableReason(update) ??
    (autoUpdate ? undefined : "「自動で更新する」を入れると選べます。")
  );
}

/** 更新の状態から、更新先のタグを取る。更新の状態でなければ null。 */
export function updateTagOf(update: Factory["update"]): string | null {
  return update.kind === "waiting" || update.kind === "updating"
    ? update.tag
    : null;
}

type RecordedVersion = { readonly tag: string | null; readonly commit: string };

function versionName(version: RecordedVersion): string {
  return version.tag ?? shortCommit(version.commit);
}

/** 設定の「版」の行が、状態の文の下に出すもの。 */
export type UpdateDisplay = {
  /** 状態の文の片の並び。 */
  readonly parts: TextPart[];
  /** 文の次の行に出す理由。なければ null。 */
  readonly reason: string | null;
  /** 理由の次の行に出す、自動で始める次の版の文。失敗を示している間だけ使う。なければ null。 */
  readonly next: string | null;
  /** 文の下に置く操作。置かなければ null。`start` は「更新する」、`cancel` は「取り消す」。 */
  readonly action: "start" | "cancel" | null;
  /**
   * 操作の置き場の高さを取っておくか。
   * 更新を始める、待つ、更新中、失敗の間は、操作が出入りしても、行の高さが跳ねないよう、取っておく。
   */
  readonly slot: boolean;
};

const COMMAND = "afkctl service status";

// 更新の流れの中の状態の文。操作が出入りしても行の高さが跳ねないよう、置き場を取っておく。
function sentence(
  parts: TextPart[],
  action: UpdateDisplay["action"] = null,
): UpdateDisplay {
  return { parts, reason: null, next: null, action, slot: true };
}

/**
 * 設定の「版」の行に出す、状態の文と、文の下の操作を決める。
 *
 * 更新の手順の名前(`afkctl service status` など)は、コードの字体の片にする。
 * 新しい版があり、更新できるときは、動いている作業があれば、終わってから更新することを添える。
 * サーバーが答えない間(`outage`)は、更新の状態に関わらず、更新中か、戻らないことを出す。
 * 自動の更新が入っていて、サーバーがその版を自分で始めるとき(`automatic`)は、作業の合間に更新することを添える。実行が進行中かには、よらない。
 * そのうち、前の更新からの間隔を待っている間(`automaticNotBefore` が今より後)は、いつ以降かも添える。
 *
 * @param update ファクトリーの状態の `update`。
 * @param options `running` は実行が進行中か。`outage` は、サーバーが答えない間の見せ方。
 *   `autoUpdate` は、自動の更新が入っているか。`now` は今の時刻。
 *   `timeZone` は、時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文と、理由と、自動で始める次の版の文と、操作と、操作の置き場の高さ。
 */
export function describeUpdate(
  update: Factory["update"],
  options: {
    readonly running: boolean;
    readonly outage: UpdateOutage;
    readonly autoUpdate: boolean;
    readonly now: Date;
    readonly timeZone?: string;
  },
): UpdateDisplay {
  if (options.outage === "restarting") {
    return sentence([plain(updatingText(updateTagOf(update)))]);
  }
  if (options.outage === "lost") {
    return sentence([
      plain("サーバーが答えません。ターミナルで "),
      code(COMMAND),
      plain(" を実行してください。"),
    ]);
  }
  switch (update.kind) {
    case "checking":
      return plainText("新しい版を確認しています");
    case "current":
      return plainText("最新です");
    case "restart-needed":
      return {
        parts: [
          plain(
            `チェックアウトは ${update.tag ?? shortCommit(update.commit)} です。`,
          ),
          code("afkctl service restart"),
          plain(" で切り替わります。"),
        ],
        reason: null,
        next: null,
        action: null,
        slot: false,
      };
    case "unknown":
      return plainText(
        "新しい版を確認できませんでした。ネットワークと gh のログインを確かめてください。",
      );
    case "not-service":
      return plainText(
        "サービスとして動かしていないため、ここからは更新を確かめられません。",
      );
    case "available":
      return update.blocker === null
        ? sentence([plain(availableSentence(update, options))], "start")
        : plainText(
            `${update.tag} があります。${BLOCKER_SENTENCES[update.blocker]}`,
          );
    case "waiting":
      return sentence(
        [
          plain(
            "進行中の作業が終わるのを待っています。新しい作業は始めません。",
          ),
        ],
        "cancel",
      );
    case "updating":
      return sentence([plain(updatingText(update.tag))]);
    case "failed":
      return failed(update, options);
  }
}

// 自動の更新が、前の更新からの間隔を待っている間の文。時刻がないときと、過ぎたときは null。
function waitingSentence(
  tag: string,
  notBefore: string | undefined,
  options: { readonly now: Date; readonly timeZone?: string },
): string | null {
  if (notBefore === undefined) return null;
  const { now, timeZone } = options;
  const at = new Date(notBefore);
  return at > now
    ? `${tag} があります。${formatReleaseTime(at, now, timeZone)} 以降に、作業の合間に更新します。`
    : null;
}

// 新しい版があり、更新できるときの文。
// 自動の更新が入っていて、サーバーがこの版を自分で始めるときは、作業の合間に更新する。
// 前の更新からの間隔を待っている間は、いつ以降かも言う。時刻が過ぎたときと、時刻を返さない古いサーバーでは、言わない。
// サーバーが始めない版(人が取り消した版、もう始めた版)と、古いサーバー(答えに `automatic` がない)では、入っていても言わない。
// ここで言わないときは、実行が進行中なら、終わってから更新することを添える。
function availableSentence(
  update: Extract<Factory["update"], { readonly kind: "available" }>,
  options: {
    readonly running: boolean;
    readonly autoUpdate: boolean;
    readonly now: Date;
    readonly timeZone?: string;
  },
): string {
  const { tag, automaticNotBefore } = update;
  if (options.autoUpdate && update.automatic === true) {
    return (
      waitingSentence(tag, automaticNotBefore, options) ??
      `${tag} があります。作業の合間に更新します。`
    );
  }
  return options.running
    ? `${tag} があります。進行中の作業が終わってから更新します。`
    : `${tag} があります。`;
}

function plainText(text: string): UpdateDisplay {
  return {
    parts: [plain(text)],
    reason: null,
    next: null,
    action: null,
    slot: false,
  };
}

// 最後の更新が失敗したときの文。もう一度始められるときだけ、「更新する」を置く。
// 自動の更新が入っていて、次の版が間隔を待っていれば、その版と、いつ以降に入るかも添える。
function failed(
  update: Extract<Factory["update"], { kind: "failed" }>,
  options: {
    readonly autoUpdate: boolean;
    readonly now: Date;
    readonly timeZone?: string;
  },
): UpdateDisplay {
  const action = update.retry === null ? null : "start";
  const { automaticNext } = update;
  const next =
    options.autoUpdate && automaticNext !== undefined
      ? waitingSentence(automaticNext.tag, automaticNext.notBefore, options)
      : null;
  switch (update.outcome) {
    case "rolled-back": {
      const target = update.to === null ? "" : `${versionName(update.to)} に`;
      const back =
        update.from === null ? "元の版に" : `${versionName(update.from)} に`;
      return {
        parts: [plain(`${target}更新できませんでした。${back}戻しました。`)],
        reason: update.message,
        next,
        action,
        slot: true,
      };
    }
    case "refused":
      return {
        parts: [plain("更新できませんでした。")],
        reason: update.message,
        next,
        action,
        slot: true,
      };
    case "unconfirmed":
      return {
        parts: [
          plain("更新が途中で止まりました。"),
          code(COMMAND),
          plain(" で確かめてください。"),
        ],
        reason: null,
        next,
        action,
        slot: true,
      };
  }
}
