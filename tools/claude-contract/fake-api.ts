import { z } from "zod";

const blockSchema = z.object({
  type: z.string(),
  is_error: z.boolean().optional(),
  content: z.unknown().optional(),
});
const requestSchema = z.object({
  model: z.string(),
  tools: z.array(z.object({ name: z.string() })).optional(),
  messages: z.array(
    z.object({ content: z.union([z.string(), z.array(blockSchema)]) }),
  ),
});

/** 道具の呼び出しの結果。 */
type Answer = { readonly text: string; readonly failed: boolean };

/**
 * モデルの API のまねをするサーバーを、この Mac だけに向けて起こす。
 *
 * 頼まれたコマンドを1つずつ Bash の道具で呼ばせ、終わったら、文で答えて終わらせる。
 *
 * @returns `ask` は、呼ばせるコマンドを決める。`answers` は、claude が送ってきた、コマンドの結果を順に返す。
 */
export function startFakeApi() {
  let commands: readonly string[] = [];
  let answers: Answer[] = [];

  // 題を付ける呼び出しなど、Bash の道具を持たないものには、短い文で答える。
  function next(body: z.infer<typeof requestSchema>): string | undefined {
    if (body.tools?.some(({ name }) => name === "Bash") !== true) {
      return undefined;
    }
    answers = body.messages
      .flatMap(({ content }) => (typeof content === "string" ? [] : content))
      .filter(({ type }) => type === "tool_result")
      .map(({ content, is_error }) => ({
        text: JSON.stringify(content),
        failed: is_error === true,
      }));
    return commands[answers.length];
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/v1/messages")) {
        return Response.json({});
      }
      const body = requestSchema.parse(await request.json());
      const command = next(body);
      const [block, delta] =
        command === undefined
          ? [
              { type: "text", text: "" },
              { type: "text_delta", text: "done" },
            ]
          : [
              {
                type: "tool_use",
                id: `toolu_${answers.length}`,
                name: "Bash",
                input: {},
              },
              {
                type: "input_json_delta",
                partial_json: JSON.stringify({ command, description: "check" }),
              },
            ];
      const events = [
        {
          type: "message_start",
          message: {
            id: `msg_${answers.length}`,
            type: "message",
            role: "assistant",
            model: body.model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        },
        { type: "content_block_start", index: 0, content_block: block },
        { type: "content_block_delta", index: 0, delta },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: {
            stop_reason: command === undefined ? "end_turn" : "tool_use",
            stop_sequence: null,
          },
          usage: { output_tokens: 1 },
        },
        { type: "message_stop" },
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
    ask(next: readonly string[]) {
      commands = next;
      answers = [];
    },
    answers: (): readonly Answer[] => answers,
    stop: () => void server.stop(true),
  };
}
