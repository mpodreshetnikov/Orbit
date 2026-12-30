import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { DraftPreviewOperation, TimeDraft } from "@/hooks/use-time-drafts";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { DraftReview } from "./time-draft-review";

const hooks = vi.hoisted(() => ({ preview: vi.fn(), mutate: vi.fn() }));
vi.mock("@/hooks/use-time-drafts", () => ({
  useTimeDraftPreview: hooks.preview,
  useTimeDraftMutation: () => ({ mutateAsync: hooks.mutate }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: () => ({ data: { tasks: [], states: [] } }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], directions: [] } }),
}));
const data: TimeWorkspace = {
  workspace: {
    id: "family",
    time_zone: "UTC",
    name: "Family",
    mode: "family",
    team_creation_policy: "admins",
  },
  me: {
    id: "member",
    display_name: "Ana",
    handle: "ana",
    role: "member",
    kind: "human",
    status: "active",
    email: null,
  },
  settings: {
    time_zone: "UTC",
    member_id: "member",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: null,
  },
  members: [
    {
      id: "helper",
      display_name: "Orbit helper",
      handle: "helper",
      role: "agent",
      kind: "agent",
      status: "active",
      email: null,
    },
  ],
  teams: [],
  links: [],
  candidates: [],
};
const draft = {
  id: "draft",
  status: "proposed",
  agent_member_id: "helper",
  expires_at: "2090-02-08T00:00:00Z",
  title: "Clean up agenda",
  revision: 3,
} as TimeDraft;
const operations: DraftPreviewOperation[] = [
  {
    op_key: "edit",
    op_type: "task.update",
    base_snapshot: { title: "Trim apple tree" },
    current: { title: "Prune fruit trees" },
    args: { title: "Prune orchard" },
    status: "pending",
    error_code: null,
    depends_on: [],
  },
  {
    op_key: "trash",
    op_type: "task.trash",
    base_snapshot: { title: "Check shed" },
    current: { title: "Check shed" },
    args: {},
    status: "pending",
    error_code: null,
    depends_on: [],
  },
];

it("shows the current preview and confirms only the selected operations with their own preview token", async () => {
  hooks.preview.mockImplementation((_workspace, _id, _revision, selected?: string[]) => ({
    data: {
      draft_id: draft.id,
      revision: 3,
      op_keys: selected ?? ["edit", "trash"],
      preview_hash: selected ? "reviewed-edit" : "all-proposals",
      operations: operations.filter(
        (operation) => !selected || selected.includes(operation.op_key),
      ),
    },
  }));
  hooks.mutate.mockResolvedValue(undefined);
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <DraftReview data={data} draft={draft} onBack={vi.fn()} />
    </NextIntlClientProvider>,
  );
  const [edit] = screen.getAllByRole("listitem");
  expect(within(edit).getByText("Assistant saw: Trim apple tree")).toBeVisible();
  expect(within(edit).getByText("Prune orchard")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Move task to trash" })).not.toBeChecked();
  expect(hooks.mutate).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm selected (1)" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({
    type: "confirm",
    requestId: expect.any(String),
    preview: expect.objectContaining({
      draft_id: draft.id,
      op_keys: ["edit"],
      preview_hash: "reviewed-edit",
    }),
  });
});

it("requires a separate decision to reject and only passes a normalized optional note", async () => {
  hooks.preview.mockReturnValue({
    data: {
      draft_id: draft.id,
      revision: 3,
      op_keys: [],
      preview_hash: "no-selection",
      operations: [],
    },
  });
  hooks.mutate.mockClear().mockResolvedValue(undefined);
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <DraftReview data={data} draft={draft} onBack={vi.fn()} />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reject…" }));
  expect(hooks.mutate).not.toHaveBeenCalled();
  await user.type(
    screen.getByRole("textbox", { name: "Reason for rejection (optional)" }),
    "  Keep the original plan.  ",
  );
  await user.click(screen.getByRole("button", { name: "Reject draft" }));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reject…" })).toBeVisible();
  expect(hooks.mutate).toHaveBeenLastCalledWith({
    type: "reject",
    draft,
    note: "Keep the original plan.",
  });
});
