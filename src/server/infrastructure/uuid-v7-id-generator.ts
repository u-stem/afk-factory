import { randomUUIDv7 } from "bun";

import type { IdGenerator } from "@/server/application/ports/id-generator";

/** UUID v7 を返す `IdGenerator`。時刻の順に並ぶので、ID の順が作った順に揃う。 */
export const uuidV7IdGenerator: IdGenerator = {
  generate: () => randomUUIDv7(),
};
