import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { padWorkEnd } from "./pad-activity";
import { undoPadUpdateFn, updatePadFromNoteFn } from "./pad.functions";

/**
 * After a note is saved and organised, let Flow update the living pad. Runs in
 * the background. On the home page the changed lines light up; elsewhere a
 * quiet toast says what changed, with Undo.
 */
export function usePadAfterSave(options: { announce?: boolean } = {}) {
  const queryClient = useQueryClient();
  const update = useServerFn(updatePadFromNoteFn);
  const undo = useServerFn(undoPadUpdateFn);
  const announce = options.announce ?? true;

  return useCallback(
    (messageId: string) => {
      void update({ data: { id: messageId } })
        .then(async ({ update: change }) => {
          if (!change) return;
          await queryClient.invalidateQueries({ queryKey: ["pad"] });
          const onPad = typeof window !== "undefined" && window.location.pathname === "/";
          if (!announce || onPad) return;
          toast(`Pad updated · ${change.summary}`, {
            action: {
              label: "Undo",
              onClick: () => {
                void undo({ data: { id: change.id } }).then(() =>
                  queryClient.invalidateQueries({ queryKey: ["pad"] }),
                );
              },
            },
          });
        })
        .catch(() => undefined)
        .finally(() => padWorkEnd(messageId));
    },
    [update, undo, queryClient, announce],
  );
}
