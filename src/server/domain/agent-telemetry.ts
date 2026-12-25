import { isOneOf } from "@/server/domain/is-one-of";

/** エージェントの OpenTelemetry のログを受ける入口のパス。API と MCP の入口とは別にする。 */
export const AGENT_TELEMETRY_PATH = "/agent-telemetry";

/**
 * 1回の起動で、残す行の上限。
 *
 * 送り手は信頼しない。作り話の大量の送信で、DB を膨らませないための歯止めである。
 * 上限を超えた分は、黙って捨てる。
 */
export const AGENT_TELEMETRY_ROWS_PER_LAUNCH = 2000;

/**
 * 1回の起動で、受けた記録の候補の数の上限。重なった通し番号も数える。
 *
 * 行の上限(`AGENT_TELEMETRY_ROWS_PER_LAUNCH`)は、残す行を縛る。これは、受けて調べる手間を縛る。
 * 超えた起動の接続は閉じる。以降の送信は、断る。
 */
export const AGENT_TELEMETRY_EVENTS_PER_LAUNCH =
  4 * AGENT_TELEMETRY_ROWS_PER_LAUNCH;

/**
 * 1回の起動で、受けてよい要求の数の上限。本文を読む前に数える。
 *
 * 残す候補の数(`AGENT_TELEMETRY_EVENTS_PER_LAUNCH`)は、残す候補でない記録を数えない。
 * 空の記録や、読めない記録を送り続ける要求は、この数で止める。
 * claude は、およそ5秒に1回までしか送らない。この数は、1日を超えて送り続ける長さである。
 * 超えた要求は、本文を読まずに断り、接続を閉じる。
 */
export const AGENT_TELEMETRY_REQUESTS_PER_LAUNCH = 20_000;

/** 1回の要求で、読むログの件数の上限。超える分は、読み飛ばす。要求は、そのまま受ける。 */
export const AGENT_TELEMETRY_RECORDS_PER_REQUEST = 1024;

/**
 * 受けるイベントの属性のうち、読み取る名前。
 *
 * ここにない属性は、読まず、残さず、ログにも出さない。
 * 利用者を示す値(`user.*`、`organization.id`)、端末と版(`terminal.type`、`app.version`)、
 * セッションと依頼の ID(`session.id`、`prompt.id`)も、ここに入れない。
 * `error` は、失敗の種類に分けるためだけに読む。文そのものは、残さない。
 */
export const AGENT_TELEMETRY_ATTRIBUTE_KEYS = [
  "event.timestamp",
  "event.sequence",
  "canonical_model",
  "model",
  "query_source",
  "effort",
  "agent_id",
  "cost_usd_micros",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_creation_tokens",
  "context_window_size",
  "duration_ms",
  "status_code",
  "error",
] as const;

/**
 * 受けた1件のイベント。送り手が書いたままで、まだ信頼しない。
 *
 * `name` はイベントの名前(`api_request` など)。
 * `attributes` は、`AGENT_TELEMETRY_ATTRIBUTE_KEYS` の名前の値だけを、文字列か数にしたもの。
 * `event.timestamp` だけは、読む側(入口)が ISO 8601 の文字列を読み、エポックからのミリ秒の数にして渡す。
 * domain は `Date` を使わないため。
 */
export type AgentTelemetryEvent = {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string | number>>;
};

/**
 * 失敗の種類の一覧。
 *
 * 前の9つは、Anthropic の API の誤りの種類である。次の2つは、API に届く前の失敗を、言葉で分けたもの。
 * どれにも当たらない失敗は、`other` にする。失敗の文そのものは、残さない。
 */
const AGENT_ERROR_TYPES = [
  "invalid_request_error",
  "authentication_error",
  "permission_error",
  "not_found_error",
  "request_too_large",
  "rate_limit_error",
  "api_error",
  "overloaded_error",
  "timeout_error",
  "billing_error",
  "timeout",
  "connection",
  "other",
] as const;

export type AgentErrorType = (typeof AGENT_ERROR_TYPES)[number];

// 起動の鍵の形。`ids` の ports が作る値(UUID の小文字の形)だけを受ける。
const LAUNCH_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 値が、起動の鍵の形かを答える。
 *
 * 起動の印の行(`agent.jsonl`)は、エージェントが書き換えられる。印から読んだ鍵は、形を確かめてから使う。
 *
 * @param value 起動の印から読んだ値。
 */
export function isLaunchKey(value: string): boolean {
  return LAUNCH_KEY_PATTERN.test(value);
}

/** 残す1件の種類。依頼の記録(`api_request`)か、失敗の記録(`api_error`)。 */
type AgentApiCallKind = "request" | "error";

/**
 * エージェントが、モデルを1回呼んだ記録。
 *
 * 読むための内訳で、費用と予算と判断の元ではない。数と名前は、どれも送り手が書いたもので、欠けることも、偽ることもある。
 * 扱いの SSOT は、docs/factory/agent.md の「モデルの呼び出しの記録」にある。
 */
export type AgentApiCall = {
  readonly kind: AgentApiCallKind;
  /** 起動したプロセスの中での、イベントの通し番号(0 から)。起動の中での重なりを見分ける。 */
  readonly sequence: number;
  /** 呼んだ時刻。UTC のミリ秒。イベントの時刻が読めなければ、受けた時刻。受けた時刻より先にはならない。 */
  readonly occurredAt: number;
  /** モデルの名前。正規の名前があれば、それを使う。 */
  readonly model: string | null;
  /** 呼んだ理由。`sdk`、`compact`、サブエージェントの名前など。 */
  readonly querySource: string | null;
  /**
   * 呼び出しに実際に使われた effort。頼まなかった起動でも、claude が決めた値が入る。知らされないか、名前の形でなければ null。
   * 値は、ファクトリーが頼める一覧(`AGENT_EFFORTS`)では絞らない。claude が足した新しい値も残すため。
   */
  readonly effort: string | null;
  /** サブエージェントの印。主のセッションの呼び出しは null。 */
  readonly agentId: string | null;
  /** 費用(100万分の1米ドル)。 */
  readonly costUsdMicros: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheCreationTokens: number | null;
  readonly contextWindowSize: number | null;
  readonly durationMs: number | null;
  /** HTTP の状態コード。失敗の記録だけが持つ。HTTP でない失敗は null。 */
  readonly statusCode: number | null;
  /** 失敗の種類。失敗の記録だけが持つ。文は残さず、決めた一覧(`AGENT_ERROR_TYPES`)の名前に分ける。 */
  readonly errorType: AgentErrorType | null;
};

// 名前に受ける形。モデルとサブエージェントと effort の名前は、素直な文字だけを受ける。
// 端末の制御文字や長い文を運べるため、DB と画面に出してよい形に絞る(`CLAUDE_CODE_VERSION_PATTERN` と同じ考え方)。
// `/` は受けない。URL を運ばせないため。`:` は、提供元のモデルの ID が使う。
// 空白を受けないので、文にはならないが、100文字の語句は運べる。指示としては読ませず、データとして出す(docs/reference/mcp.md の「返さないもの」)。
// 読み出す側(MCP の入口)も、同じ形で確かめ直すので、出す。
export const AGENT_NAME_PATTERN = /^[\w.:[\]-]{1,100}$/;

// 失敗の文から、誤りの種類を探す形。外側の `{"type":"error"}` ではなく、中の誤りの種類を取る。
const ERROR_TYPE_PATTERN = /"type"\s*:\s*"([a-z_]{1,40})"/g;
const TIMEOUT_PATTERN = /time[ds]?[ -]?out/i;
const CONNECTION_PATTERN =
  /connect|ECONN|ENOTFOUND|EAI_AGAIN|network|socket|fetch failed/i;

// 時刻の下限。受けた時刻より、これより前のイベントの時刻は、読まない。
const OCCURRED_AT_WINDOW_MS = 24 * 60 * 60 * 1000;

// 数の上限。これを超える値は、作り話か誤りとみなして、その欄だけ捨てる。
const SEQUENCE_MAX = 1_000_000_000;
const TOKENS_MAX = 1_000_000_000;
const COST_MICROS_MAX = 1_000_000_000_000;
const DURATION_MAX_MS = 24 * 60 * 60 * 1000;
const STATUS_CODE_MIN = 100;
const STATUS_CODE_MAX = 599;

// `Map` で引く。`constructor` や `__proto__` のような、継承された名前を、種類として拾わないため。
const KINDS: ReadonlyMap<string, AgentApiCallKind> = new Map([
  ["api_request", "request"],
  ["api_error", "error"],
]);

/**
 * 値が、決めた一覧(`AGENT_ERROR_TYPES`)の失敗の種類かを答える。
 *
 * @param name 保存した失敗の種類。
 */
export function isAgentErrorType(name: string): name is AgentErrorType {
  return isOneOf(AGENT_ERROR_TYPES, name);
}

/**
 * 値が、残す記録の種類(`AgentApiCallKind`)かを答える。
 *
 * @param name 保存した種類。
 */
export function isAgentApiCallKind(name: string): name is AgentApiCallKind {
  return name === "request" || name === "error";
}

// 上限までの、0 以上の整数だけを返す。文字列の10進数も受ける(OTLP の JSON は、整数を文字列でも運ぶ)。
function boundedInt(
  value: string | number | undefined,
  max: number,
  min = 0,
): number | null {
  const number =
    typeof value === "string" && /^\d{1,16}$/.test(value)
      ? Number(value)
      : value;
  if (typeof number !== "number" || !Number.isSafeInteger(number)) return null;
  return number >= min && number <= max ? number : null;
}

// 形に合う名前だけを返す。合わなければ null。
function nameOf(value: string | number | undefined): string | null {
  return typeof value === "string" && AGENT_NAME_PATTERN.test(value)
    ? value
    : null;
}

// イベントの時刻を、受けた時刻より先にも、1日より前にもしないで返す。読めなければ、受けた時刻。
function occurredAtOf(
  value: string | number | undefined,
  receivedAt: number,
): number {
  const time = boundedInt(value, Number.MAX_SAFE_INTEGER);
  if (time === null || time < receivedAt - OCCURRED_AT_WINDOW_MS) {
    return receivedAt;
  }
  return Math.min(time, receivedAt);
}

// 失敗の文を、決めた一覧の種類に分ける。文は残さない。ないときは null。
// 一覧の名前を持つ `"type":"<名前>"` があれば、その名前にする。外側の `{"type":"error"}` は、一覧にないので、飛ばす。
function errorTypeOf(
  value: string | number | undefined,
): AgentErrorType | null {
  if (typeof value !== "string") return null;
  for (const [, name] of value.matchAll(ERROR_TYPE_PATTERN)) {
    if (name !== undefined && isAgentErrorType(name)) return name;
  }
  if (TIMEOUT_PATTERN.test(value)) return "timeout";
  if (CONNECTION_PATTERN.test(value)) return "connection";
  return "other";
}

/**
 * 受けた1件のイベントを、残す記録にする。
 *
 * 残すのは、`api_request` と `api_error` だけである。ほかのイベントは捨てる。
 * 通し番号(`event.sequence`)が整数でないか、範囲の外なら、記録ごと捨てる。重なりを見分けられないため。
 * 失敗の文は、残さない。決めた一覧の種類に分けた名前だけを、残す。
 * ほかの欄は、形か範囲に合わなければ、その欄だけ null にする。記録は捨てない。
 *
 * @param event 受けたイベント。
 * @param receivedAt 受けた時刻。UTC のミリ秒。イベントの時刻が読めないときに使い、イベントの時刻の上限にもなる。
 * @returns 残す記録。残さないイベントと、通し番号を読めないイベントは null。
 */
export function normalizeAgentTelemetryEvent(
  event: AgentTelemetryEvent,
  receivedAt: number,
): AgentApiCall | null {
  const kind = KINDS.get(event.name);
  if (kind === undefined) return null;
  const { attributes } = event;
  const sequence = boundedInt(attributes["event.sequence"], SEQUENCE_MAX);
  if (sequence === null) return null;
  return {
    kind,
    sequence,
    occurredAt: occurredAtOf(attributes["event.timestamp"], receivedAt),
    model: nameOf(attributes["canonical_model"]) ?? nameOf(attributes["model"]),
    querySource: nameOf(attributes["query_source"]),
    effort: nameOf(attributes["effort"]),
    agentId: nameOf(attributes["agent_id"]),
    costUsdMicros: boundedInt(attributes["cost_usd_micros"], COST_MICROS_MAX),
    inputTokens: boundedInt(attributes["input_tokens"], TOKENS_MAX),
    outputTokens: boundedInt(attributes["output_tokens"], TOKENS_MAX),
    cacheReadTokens: boundedInt(attributes["cache_read_tokens"], TOKENS_MAX),
    cacheCreationTokens: boundedInt(
      attributes["cache_creation_tokens"],
      TOKENS_MAX,
    ),
    contextWindowSize: boundedInt(
      attributes["context_window_size"],
      TOKENS_MAX,
    ),
    durationMs: boundedInt(attributes["duration_ms"], DURATION_MAX_MS),
    statusCode:
      kind === "error"
        ? boundedInt(
            attributes["status_code"],
            STATUS_CODE_MAX,
            STATUS_CODE_MIN,
          )
        : null,
    errorType: kind === "error" ? errorTypeOf(attributes["error"]) : null,
  };
}
