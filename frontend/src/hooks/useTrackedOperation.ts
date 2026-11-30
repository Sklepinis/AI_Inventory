import { useCallback, useEffect, useState } from "react";
import { http, openSocket } from "../services/api";
import { Operation } from "../types";

/** Follows an operation while it is processed: WebSocket messages + a periodic fallback check. */
export function useTrackedOperation() {
  const [op, setOp] = useState<Operation | null>(null);
  const id = op?.id;
  const processing = op?.status === "PROCESSING";

  const refresh = useCallback(async () => {
    if (id == null) return;
    try { setOp((await http.get(`/api/recognition/${id}`)).data); } catch { /* will try again */ }
  }, [id]);

  useEffect(() => {
    if (!processing) return;
    const close = openSocket((m) => {
      if (m.type === "operation" && m.operation?.id === id && m.operation.status !== "PROCESSING") refresh();
    });
    const t = setInterval(refresh, 1500);
    return () => { close(); clearInterval(t); };
  }, [processing, id, refresh]);

  return { op, setOp, refresh };
}
