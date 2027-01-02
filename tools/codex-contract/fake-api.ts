import { z } from "zod";

const requestSchema = z.object({
  input: z.array(
    z.object({ type: z.string(), output: z.unknown().optional() }),
  ),
});

/** 道具の呼び出しを、codex がモデルに渡す JavaScript の文で表したもの。 */
export type Call = string;

/**
 * モデルの API のまねをするサーバーを、この Mac だけに向けて起こす。
 *
 * 頼まれた呼び出しを1つずつ `exec` の道具で呼ばせ、終わったら、文で答えて終わらせる。
 *
 * @returns `ask` は、呼ばせるものと、最後の文を決める。`answers` は、codex が送ってきた結果を順に返す。`sent` は、最初に送ってきた本文の全文を返す。
 */
export function startFakeApi() {
  let calls: readonly Call[] = [];
  let last = "";
  let answers: readonly string[] = [];
  let before: number | undefined;
  let sent = "";
  let count = 0;

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/responses")) {
        return new Response("", { status: 404 });
      }
      const text = await request.text();
      if (sent === "") sent = text;
      count += 1;
      const outputs = requestSchema
        .parse(JSON.parse(text))
        .input.filter(({ type }) => type === "custom_tool_call_output")
        .map(({ output }) => JSON.stringify(output));
      // 続けた起動は、前の起動の結果も送ってくる。
      before ??= outputs.length;
      answers = outputs.slice(before);
      const input = calls[answers.length];
      const id = `r${count}`;
      const item =
        input === undefined
          ? {
              type: "message",
              role: "assistant",
              id: `m${id}`,
              content: [{ type: "output_text", text: last }],
            }
          : {
              type: "custom_tool_call",
              id: `f${id}`,
              call_id: `c${id}`,
              name: "exec",
              input,
            };
      const events = [
        { type: "response.created", response: { id } },
        { type: "response.output_item.done", output_index: 0, item },
        {
          type: "response.completed",
          response: {
            id,
            usage: {
              input_tokens: 100,
              input_tokens_details: { cached_tokens: 40 },
              output_tokens: 10,
              output_tokens_details: { reasoning_tokens: 2 },
              total_tokens: 110,
            },
          },
        },
      ];
      return new Response(
        events
          .map(
            (event) =>
              `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          )
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const { port } = server;
  if (port === undefined) throw new Error("The fake API has no port");
  return {
    port,
    ask(next: readonly Call[], message = "done") {
      calls = next;
      last = message;
      answers = [];
      before = undefined;
      sent = "";
      count = 0;
    },
    answers: () => answers,
    sent: () => sent,
    count: () => count,
    stop: () => void server.stop(true),
  };
}
