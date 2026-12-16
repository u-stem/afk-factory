import { toSingleLine } from "@/server/domain/untrusted-text";

/** エージェントの OpenTelemetry のログを受ける入口のパス。API と MCP の入口とは別にする。 */
export const AGENT_TELEMETRY_PATH = "/agent-telemetry";

/**
 * 1回の起動で、残す行の上限。
 *
 * 送り手は信頼しない。作り話の大量の送信で、DB を膨らませないための歯止めである。
 * 上限を超えた分は、黙って捨てる。
 */
export const AGENT_TELEMETRY_ROWS_PER_LAUNCH = 5000;

/**
 * 受けるイベントの属性のうち、読み取る名前。
 *
 * ここにない属性は、読まず、残さず、ログにも出さない。
 * 利用者を示す値(`user.*`、`organization.id`)、端末と版(`terminal.type`、`app.version`)、
 * セッションと依頼の ID(`session.id`、`prompt.id`)も、ここに入れない。
 */
export const AGENT_TELEMETRY_ATTRIBUTE_KEYS = [
  "event.timestamp",
  "event.sequence",
  "canonical_model",
  "model",
  "query_source",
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

/** 残す1件の種類。依頼の記録(`api_request`)か、失敗の記録(`api_error`)。 */
export type AgentApiCallKind = "request" | "error";

/**
 * エージェントが、モデルを1回呼んだ記録。
 *
 * 読むための内訳で、費用と予算と統計の元ではない。実行の費用は、`result` が知らせる合計(`total_cost_usd`)が決める。
 * 数と名前は、どれも送り手が書いたもので、欠けることも、偽ることもある。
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
  /** 失敗の文。失敗の記録だけが持つ。 */
  readonly error: string | null;
};

// 名前に受ける形。モデルとサブエージェントの名前は、素直な文字だけを受ける。
// 端末の制御文字や長い文を運べるため、DB と画面に出してよい形に絞る(`CLAUDE_CODE_VERSION_PATTERN` と同じ考え方)。
const NAME_PATTERN = /^[\w.:/[\]-]{1,100}$/;

// 失敗の文の長さの上限(コードポイントの数)。
const ERROR_MAX_LENGTH = 300;

// 数の上限。これを超える値は、作り話か誤りとみなして、その欄だけ捨てる。
const SEQUENCE_MAX = 1_000_000_000;
const TOKENS_MAX = 1_000_000_000;
const COST_MICROS_MAX = 1_000_000_000_000;
const DURATION_MAX_MS = 24 * 60 * 60 * 1000;
const STATUS_CODE_MIN = 100;
const STATUS_CODE_MAX = 599;

const KINDS: Readonly<Record<string, AgentApiCallKind>> = {
  api_request: "request",
  api_error: "error",
};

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
  return typeof value === "string" && NAME_PATTERN.test(value) ? value : null;
}

// イベントの時刻を、受けた時刻より先にしないで返す。読めなければ、受けた時刻。
function occurredAtOf(
  value: string | number | undefined,
  receivedAt: number,
): number {
  const time = boundedInt(value, Number.MAX_SAFE_INTEGER);
  return time === null ? receivedAt : Math.min(time, receivedAt);
}

// 失敗の文を、1行の短い文にする。空なら null。
function errorTextOf(value: string | number | undefined): string | null {
  if (typeof value !== "string") return null;
  const text = toSingleLine(value, ERROR_MAX_LENGTH).trim();
  return text === "" ? null : text;
}

/**
 * 受けた1件のイベントを、残す記録にする。
 *
 * 残すのは、`api_request` と `api_error` だけである。ほかのイベントは捨てる。
 * 通し番号(`event.sequence`)が整数でないか、範囲の外なら、記録ごと捨てる。重なりを見分けられないため。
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
  const kind = KINDS[event.name];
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
    error: kind === "error" ? errorTextOf(attributes["error"]) : null,
  };
}
