import { z } from "zod";

import { entityId } from "@/server/presentation/entity-id";

// 離席を終える本文。終える離席の ID を受ける。古い画面の終了を、新しい離席に当てないため。
export const awayReturnBody = z.object({ id: entityId });
