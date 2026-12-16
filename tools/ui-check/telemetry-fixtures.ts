/**
 * 偽の claude が、起動の終わる前に、ファクトリーへ送る、モデルを呼んだ記録(OpenTelemetry のログ)の素材。
 *
 * 作業ログのタブの、起動ごとの内訳(費用、失敗した呼び出し、文脈の大きさ)を撮るため、本物の `api_request` と `api_error` の形で、決まった値を出す。
 * 値は、題と、セッションの何回目の起動かだけで決まる。撮影のたびに変わらない。
 * 費用は、起動の費用(`result` の合計の増え分)を3つの依頼に分け、足すと同じになる。
 * 3つの依頼は、別のモデルを呼ぶ。統計の「モデル」のタブが、費用の違う3つのモデルの行と、失敗のある行と、名前のない行を見せるため。
 */

import { STOP_ITEMS } from "./stop-fixtures";

/**
 * 内訳の見え方の種類。
 *
 * - `ordinary`: 失敗がなく、文脈の窓にも余裕がある
 * - `rate-limited`: 失敗した呼び出しが2回あり、どちらも利用の上限(429)
 * - `near-limit`: 主のセッションの文脈が、窓の92%に達する
 */
export type TelemetryKind = "ordinary" | "rate-limited" | "near-limit";

/**
 * 題と、セッションの何回目の起動かから、見え方の種類を決める。
 *
 * 入力待ちの見本の項目だけが、最初の起動で失敗を、2回目の起動で窓の限りを見せる。ほかは、ふつうである。
 *
 * @param title セッションの題。
 * @param launch セッションの何回目の起動か(1から)。
 */
export function telemetryKindOf(
  title: string | null,
  launch: number,
): TelemetryKind {
  if (title !== STOP_ITEMS.awaitingInput.title) return "ordinary";
  if (launch === 1) return "rate-limited";
  return launch === 2 ? "near-limit" : "ordinary";
}

// 3つの依頼の費用の割合(合計 100)。最後の依頼が、端数を受ける。モデルの費用が、行の間で大きく違って見えるようにする。
const COST_SHARES = [60, 30, 10] as const;

// 3つの依頼が呼ぶモデル。費用の割合と同じ順で、高い順に並ぶ。
const REQUEST_MODELS = [
  "claude-opus-4-8",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
] as const;

// 1つの依頼の文脈の大きさ(入力、キャッシュの読み、キャッシュの書き)。ふつうの起動は、窓の 2% から 14% までに収まる。
const ORDINARY_CONTEXTS = [
  { input: 1200, cacheRead: 18_000, cacheCreation: 2800 },
  { input: 1500, cacheRead: 52_000, cacheCreation: 6500 },
  { input: 1800, cacheRead: 118_000, cacheCreation: 9200 },
] as const;

// 窓の限りに近づく起動の、文脈の大きさ。最後の依頼が 184000 で、窓(200000)の 92% になる。
const NEAR_LIMIT_CONTEXTS = [
  { input: 900, cacheRead: 80_000, cacheCreation: 12_100 },
  { input: 1100, cacheRead: 128_000, cacheCreation: 15_900 },
  { input: 400, cacheRead: 160_000, cacheCreation: 23_600 },
] as const;

const ORDINARY_WINDOW = 1_000_000;
const NEAR_LIMIT_WINDOW = 200_000;
const RATE_LIMIT_ERROR = JSON.stringify({
  type: "error",
  error: { type: "rate_limit_error", message: "Rate limited" },
});

type Attributes = Record<string, string | number>;

// 起動の費用(米ドル)を、100万分の1ドルの3つの整数に分ける。足すと、起動の費用に等しい。
function costSplitMicros(costUsd: number): readonly number[] {
  const total = Math.round(costUsd * 1_000_000);
  const first = Math.round((total * COST_SHARES[0]) / 100);
  const second = Math.round((total * COST_SHARES[1]) / 100);
  return [first, second, total - first - second];
}

// OTLP の属性の1件。整数は、本物と同じく、10進数の文字列の `intValue` で運ぶ。
function attribute(key: string, value: string | number) {
  return {
    key,
    value:
      typeof value === "string"
        ? { stringValue: value }
        : { intValue: String(value) },
  };
}

function logRecord(name: string, attributes: Attributes) {
  return {
    body: { stringValue: `claude_code.${name}` },
    attributes: [
      attribute("event.name", name),
      ...Object.entries(attributes).map(([key, value]) =>
        attribute(key, value),
      ),
    ],
  };
}

/**
 * 1回の起動が送る、OTLP/HTTP の JSON の本文を作る。
 *
 * 依頼は3つで、費用を分け合う。失敗の種類(`rate-limited`)では、1つ目の依頼の後に、失敗が2つ入る。
 * 通し番号は、起動したプロセスの中で、0 から順に振る。
 *
 * @param input `title` と `launch` は、種類を決める。`costUsd` は、この起動の費用。`at` は、イベントの時刻。
 * @returns 本文。JSON にして送る。
 */
export function telemetryBody(input: {
  readonly title: string | null;
  readonly launch: number;
  readonly costUsd: number;
  readonly at: Date;
}) {
  const kind = telemetryKindOf(input.title, input.launch);
  const contexts =
    kind === "near-limit" ? NEAR_LIMIT_CONTEXTS : ORDINARY_CONTEXTS;
  const window = kind === "near-limit" ? NEAR_LIMIT_WINDOW : ORDINARY_WINDOW;
  const costs = costSplitMicros(input.costUsd);
  const events: { name: string; attributes: Attributes }[] = [];
  contexts.forEach((context, index) => {
    events.push({
      name: "api_request",
      attributes: {
        // 窓の限りに近づく起動の、最後の依頼は、モデルの名前を知らせない。名前のない行を、統計の「モデル」のタブで撮るため。
        ...(kind === "near-limit" && index === contexts.length - 1
          ? {}
          : { model: REQUEST_MODELS[index] ?? REQUEST_MODELS[0] }),
        query_source: "sdk",
        cost_usd_micros: costs[index] ?? 0,
        input_tokens: context.input,
        output_tokens: 600 + index * 150,
        cache_read_tokens: context.cacheRead,
        cache_creation_tokens: context.cacheCreation,
        context_window_size: window,
        duration_ms: 3200 + index * 900,
      },
    });
    if (kind === "rate-limited" && index === 0) {
      for (const _ of [0, 1]) {
        events.push({
          name: "api_error",
          attributes: {
            model: REQUEST_MODELS[0],
            query_source: "sdk",
            status_code: 429,
            error: RATE_LIMIT_ERROR,
            duration_ms: 400,
          },
        });
      }
    }
  });
  const stamp = input.at.toISOString();
  return {
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: events.map((event, sequence) =>
              logRecord(event.name, {
                "event.timestamp": stamp,
                "event.sequence": sequence,
                ...event.attributes,
              }),
            ),
          },
        ],
      },
    ],
  };
}

// `OTEL_EXPORTER_OTLP_HEADERS` の `Authorization=Bearer <値>` から、ヘッダーの値(`Bearer <値>`)を取る。
function authorizationOf(headers: string | undefined): string | null {
  const prefix = "Authorization=";
  return headers?.startsWith(prefix) === true
    ? headers.slice(prefix.length)
    : null;
}

/**
 * 記録を、環境変数が指す送り先へ送る。本物の claude と同じく、JSON を POST し、答えを待つ。
 *
 * 送り先の変数がなければ、何もしない。送れなくても(接続の失敗、断られた、時間切れ)、投げない。記録は、読むための内訳だから。
 *
 * @param env 環境変数。`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` と `OTEL_EXPORTER_OTLP_HEADERS` を読む。
 * @param body `telemetryBody` の戻り値。
 * @returns 送ったか。送り先がないときと、送れなかったときは false。
 */
export async function postTelemetry(
  env: Readonly<Record<string, string | undefined>>,
  body: ReturnType<typeof telemetryBody>,
): Promise<boolean> {
  const endpoint = env["OTEL_EXPORTER_OTLP_LOGS_ENDPOINT"];
  if (endpoint === undefined || endpoint === "") return false;
  const authorization = authorizationOf(env["OTEL_EXPORTER_OTLP_HEADERS"]);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization === null ? {} : { Authorization: authorization }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
