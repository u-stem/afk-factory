/**
 * 偽の claude が、起動の終わる前に、ファクトリーへ送る、モデルを呼んだ記録(OpenTelemetry のログ)の素材。
 *
 * 作業ログのタブの、起動ごとの内訳(費用、文脈の大きさ)を出すため、本物の `api_request` の形で、決まった値を出す。
 * 値は、起動の費用だけで決まる。回ごとに変わらない。
 * 費用は、起動の費用(`result` の合計の増え分)を3つの依頼に分け、足すと同じになる。
 * 3つの依頼は、別のモデルを呼ぶ。統計の「モデル」のタブに、費用の違う3つのモデルの行が出るため。
 */

// 3つの依頼の費用の割合(合計 100)。最後の依頼が、端数を受ける。モデルの費用が、行の間で大きく違って見えるようにする。
const COST_SHARES = [60, 30, 10] as const;

// 3つの依頼が呼ぶモデル。費用の割合と同じ順で、高い順に並ぶ。
const REQUEST_MODELS = [
  "claude-opus-4-8",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
] as const;

// 3つの依頼に実際に使われた effort。effort の違う起動と、effort を知らせない古い claude の両方を、1つの起動で見せる。
const REQUEST_EFFORTS = ["high", "medium", undefined] as const;

// 1つの依頼の文脈の大きさ(入力、キャッシュの読み、キャッシュの書き)。窓の 2% から 14% までに収まる。
const CONTEXTS = [
  { input: 1200, cacheRead: 18_000, cacheCreation: 2800 },
  { input: 1500, cacheRead: 52_000, cacheCreation: 6500 },
  { input: 1800, cacheRead: 118_000, cacheCreation: 9200 },
] as const;

const CONTEXT_WINDOW = 1_000_000;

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
 * 依頼は3つで、費用を分け合う。
 * 通し番号は、起動したプロセスの中で、0 から順に振る。
 *
 * @param input `costUsd` は、この起動の費用。`at` は、イベントの時刻。
 * @returns 本文。JSON にして送る。
 */
export function telemetryBody(input: {
  readonly costUsd: number;
  readonly at: Date;
}) {
  const costs = costSplitMicros(input.costUsd);
  const events: { name: string; attributes: Attributes }[] = [];
  CONTEXTS.forEach((context, index) => {
    const effort = REQUEST_EFFORTS[index];
    events.push({
      name: "api_request",
      attributes: {
        model: REQUEST_MODELS[index] ?? REQUEST_MODELS[0],
        query_source: "sdk",
        ...(effort === undefined ? {} : { effort }),
        cost_usd_micros: costs[index] ?? 0,
        input_tokens: context.input,
        output_tokens: 600 + index * 150,
        cache_read_tokens: context.cacheRead,
        cache_creation_tokens: context.cacheCreation,
        context_window_size: CONTEXT_WINDOW,
        duration_ms: 3200 + index * 900,
      },
    });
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
