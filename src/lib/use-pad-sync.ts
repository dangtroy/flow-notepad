import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { undoPadUpdateFn, updatePadFromNoteFn } from "./pad.functions";

/**
 * After a note is saved and organised, let Flow update the living pad. Runs in
 * the background; when something changed, a quiet toast says what, with Undo.
 */
export function usePadAfterSave(options: { announce?: boolean } = {}) {
  const queryClient = useQueryClient();
  const update = useServerFn(updatePadFromNoteFn);
  const undo = useServerFn(undoPadUpdateFn);
  const announce = options.announce ?? true;

  return useCallback(
    (messageId: string) => {
      void update({ data: { id: messageId } })
        .then(({ update: change }) => {
          if (!change) return;
          void queryClient.invalidateQueries({ queryKey: ["pad"] });
          if (!announce) return;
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
        .catch(() => undefined);
    },
    [update, undo, queryClient, announce],
  );
}
