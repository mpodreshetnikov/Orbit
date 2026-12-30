"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database, Json } from "@/types/database";
import { authorization, useTimeUserId } from "./use-time-workspace";
import {
  catalogKey,
  goalsKey,
  plansKey,
  tasksKey,
  timeWorkspaceQueries,
  trashKey,
} from "./time-query-keys";

const draftsKey = "time-drafts";
type DraftRow = Database["public"]["Tables"]["time_drafts"]["Row"];
const draftFields =
  "id,workspace_id,agent_member_id,sponsor_member_id,title,rationale,status,status_reason,attention,ops_total,ops_applied,ops_skipped,created_at,expires_at,decided_at,decision_note,revision";
export type TimeDraft = Pick<
  DraftRow,
  | "id"
  | "workspace_id"
  | "agent_member_id"
  | "sponsor_member_id"
  | "title"
  | "rationale"
  | "status"
  | "status_reason"
  | "attention"
  | "ops_total"
  | "ops_applied"
  | "ops_skipped"
  | "created_at"
  | "expires_at"
  | "decided_at"
  | "decision_note"
  | "revision"
>;
export type DraftPreviewOperation = {
  op_key: string;
  op_type: string;
  base_snapshot: Json;
  current: Json;
  args: Json;
  status: string;
  error_code: string | null;
  depends_on: string[];
  result?: Json;
};
export type DraftPreview = {
  draft_id: string;
  revision: number;
  op_keys: string[];
  preview_hash: string;
  operations: DraftPreviewOperation[];
};
type DraftReceipt = {
  id: string;
  status: string;
  revision: number;
  ops_applied: number;
  ops_skipped: number;
  error_code?: string;
  op_key?: string;
};

export class TimeDraftError extends Error {
  constructor(
    public readonly code?: string,
    public readonly opKey?: string,
  ) {
    super("Time draft request failed");
  }
}

export function useTimeDrafts(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [draftsKey, userId, workspaceId, "list"],
    enabled: Boolean(userId),
    retry: false,
    gcTime: 0,
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const all: TimeDraft[] = [];
      const size = 200;
      for (let offset = 0; ; offset += size) {
        signal.throwIfAborted();
        const { data, error } = await db
          .from("time_drafts")
          .select(draftFields)
          .eq("workspace_id", workspaceId)
          .order("created_at", { ascending: false })
          .order("id")
          .range(offset, offset + size - 1)
          .abortSignal(signal)
          .setHeader("Authorization", auth);
        if (error || !data) throw new TimeDraftError(error?.code);
        all.push(...data);
        if (data.length < size) return all;
      }
    },
  });
}

export function useTimeDraftPreview(
  workspaceId: string,
  id: string,
  revision: number,
  selected?: string[],
  enabled = true,
) {
  const userId = useTimeUserId();
  return useQuery<DraftPreview>({
    queryKey: [draftsKey, userId, workspaceId, "preview", id, revision, selected],
    enabled: Boolean(userId && id && enabled),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_preview_draft", {
          p_workspace_id: workspaceId,
          p_draft_id: id,
          p_op_keys: selected,
        })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (
        error ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        !("operations" in data)
      )
        throw new TimeDraftError(error?.code);
      return data as unknown as DraftPreview;
    },
  });
}

export type DraftAction =
  | { type: "confirm"; preview: DraftPreview; requestId: string }
  | { type: "reject"; draft: Pick<TimeDraft, "id" | "revision">; note?: string };

export function useTimeDraftMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [draftsKey, userId, workspaceId],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: DraftAction): Promise<DraftReceipt | null> => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const args = { p_workspace_id: workspaceId };
      if (action.type === "reject") {
        const { error } = await db
          .rpc("time_reject_draft", {
            ...args,
            p_draft_id: action.draft.id,
            p_expected_revision: action.draft.revision,
            p_note: action.note,
          })
          .setHeader("Authorization", auth);
        if (error) throw new TimeDraftError(error.code);
        return null;
      }
      const { preview } = action;
      const { data, error } = await db
        .rpc("time_confirm_draft", {
          ...args,
          p_draft_id: preview.draft_id,
          p_expected_revision: preview.revision,
          p_op_keys: preview.op_keys,
          p_preview_hash: preview.preview_hash,
          p_request_id: action.requestId,
        })
        .setHeader("Authorization", auth);
      if (error || !data || typeof data !== "object" || Array.isArray(data))
        throw new TimeDraftError(error?.code);
      const receipt = data as DraftReceipt;
      if (receipt.error_code) throw new TimeDraftError(receipt.error_code, receipt.op_key);
      return receipt;
    },
    onSettled: async (_data, error) => {
      const keys = error
        ? [draftsKey]
        : [
            draftsKey,
            tasksKey,
            catalogKey,
            goalsKey,
            plansKey,
            trashKey,
            "time-tracking",
            "time-reports",
            "time-notifications",
          ];
      await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...keys));
    },
  });
}
