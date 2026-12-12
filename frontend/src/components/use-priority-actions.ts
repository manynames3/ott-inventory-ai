import { useContext, useEffect, useMemo } from "react";

import { ActionCountContext } from "@/components/app-shell";
import type { DashboardResponse } from "@/lib/api";
import { buildPriorityActions } from "@/lib/priority-actions";

export function usePriorityActions(dashboard: DashboardResponse | null) {
  const reportCount = useContext(ActionCountContext);
  const actions = useMemo(() => dashboard ? buildPriorityActions(dashboard) : [], [dashboard]);
  useEffect(() => {
    reportCount(dashboard ? actions.length : null);
    return () => reportCount(null);
  }, [dashboard, actions.length, reportCount]);
  return actions;
}
