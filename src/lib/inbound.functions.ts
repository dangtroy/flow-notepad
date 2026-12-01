import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { createInboundKey, inboundStatus, revokeInboundKey } from "./inbound.server";

export const getInboundStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({
    status: await inboundStatus(context.supabase as never, context.userId),
  }));

/** Makes a new key (the old one stops working) and returns it once. */
export const createInboundKeyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({
    key: await createInboundKey(context.supabase as never, context.userId),
  }));

export const revokeInboundKeyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await revokeInboundKey(context.supabase as never, context.userId);
    return { ok: true };
  });
