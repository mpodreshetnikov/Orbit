import type { QueryKey } from "@tanstack/react-query";

export const catalogKey = "time-catalog";
export const tasksKey = "time-tasks";
export const goalsKey = "time-goals";
export const plansKey = "time-plans";
export const trashKey = "time-trash";
export const trackingKey = "time-tracking";

export function timeWorkspaceQueries(
  userId: string | null | undefined,
  workspaceId: string,
  ...features: string[]
) {
  return {
    predicate: ({ queryKey }: { queryKey: QueryKey }) =>
      queryKey[1] === userId &&
      queryKey[2] === workspaceId &&
      features.some((key) => key === queryKey[0]),
  };
}
