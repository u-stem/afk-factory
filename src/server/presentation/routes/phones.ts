import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import { jsonBody } from "@/server/presentation/routes/validators";
import { emptyBody } from "@/server/presentation/schemas/common";

/**
 * デバイスの登録と取り外しのルート。Mac の画面だけが使い、デバイスの入口には出さない。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function phoneRoutes(useCases: Pick<ApiUseCases, "phones">) {
  return new Hono()
    .get("/phones", async (c) => {
      const { phones, registration, tunnel } = await useCases.phones.view();
      return c.json(
        {
          phones: phones.map((phone) => ({
            id: phone.id,
            name: phone.name,
            registeredAt: phone.registeredAt.toISOString(),
            lastUsedAt: phone.lastUsedAt?.toISOString() ?? null,
          })),
          registration,
          // ログイン名は、画面に要らないので返さない。
          tunnel: {
            kind: tunnel.kind,
            host: "host" in tunnel ? tunnel.host : null,
            command:
              tunnel.kind === "moved"
                ? null
                : useCases.phones.tunnelCommand(tunnel.kind),
          },
        },
        200,
      );
    })
    .post("/phones/registration", jsonBody(emptyBody), async (c) =>
      (await useCases.phones.start())
        ? c.body(null, 204)
        : c.json({ error: "not_ready" }, 409),
    )
    .delete("/phones/registration", (c) => {
      useCases.phones.stop();
      return c.body(null, 204);
    })
    .post(
      "/phones/registration/requests/:id/allow",
      jsonBody(emptyBody),
      (c) =>
        useCases.phones.allow(c.req.param("id"))
          ? c.body(null, 204)
          : c.json(NOT_FOUND, 404),
    )
    .delete("/phones/registration/requests/:id", (c) => {
      useCases.phones.refuse(c.req.param("id"));
      return c.body(null, 204);
    })
    .delete("/phones/:id", (c) =>
      useCases.phones.remove(c.req.param("id"))
        ? c.body(null, 204)
        : c.json(NOT_FOUND, 404),
    );
}
