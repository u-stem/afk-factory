import { z } from "zod";

import type { DesignMockupFormat } from "@/server/application/ports/design-mockup-format";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

const mockupAsked = z.object({
  html: z.string().nullable(),
  reason: z.string().nullable(),
  openPoints: z.array(z.string()),
});

/** 画面のモックアップの形。長さと件数の上限は、頼む文で伝え、`readMockup` が見る。 */
export const DESIGN_MOCKUP_FORMAT: DesignMockupFormat = {
  jsonSchema: toAgentJsonSchema(mockupAsked),
  parse: (value) => mockupAsked.safeParse(value).data,
};
