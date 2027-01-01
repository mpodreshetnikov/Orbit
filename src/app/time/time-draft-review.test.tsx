import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  TimeDraftError,
  type DraftPreviewOperation,
  type TimeDraft,
} from "@/hooks/use-time-drafts";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { DraftReview } from "./time-draft-review";
import { DraftInboxEntry, TimeDrafts } from "./time-drafts";

const hooks = vi.hoisted(() => ({
  drafts: vi.fn(),
  preview: vi.fn(),
  mutate: vi.fn(),
  mutationState: vi.fn(),
  catalog: vi.fn(),
  tasks: vi.fn(),
}));
vi.mock("@/hooks/use-time-drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-time-drafts")>()),
  useTimeDrafts: hooks.drafts,
  useTimeDraftPreview: hooks.preview,
  useTimeDraftMutation: () => ({ mutateAsync: hooks.mutate, ...hooks.mutationState() }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: hooks.tasks,
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: hooks.catalog,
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
      id: "member",
      display_name: "Ana",
      handle: "ana",
      role: "member",
      kind: "human",
      status: "active",
      email: null,
    },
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
  teams: [{ id: "garden", key: "G", name: "Garden", archived_at: null, color_index: 0 }],
  links: [],
  candidates: [],
};
const draft = {
  id: "draft",
  status: "proposed",
  agent_member_id: "helper",
  expires_at: "2090-02-08T00:00:00Z",
  title: "Clean up agenda",
  ops_total: 2,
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

function frame(child: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {child}
    </NextIntlClientProvider>
  );
}

function show(child: React.ReactElement) {
  const { rerender } = render(frame(child));
  return {
    user: userEvent.setup(),
    refresh: (next = child) => rerender(frame(React.cloneElement(next))),
  };
}

function mockPreview(ops: DraftPreviewOperation[]) {
  hooks.preview.mockImplementation(
    (_workspace, id, revision, selected?: string[], enabled = true) => ({
      data: enabled
        ? {
            draft_id: id,
            revision,
            op_keys: selected ?? ops.map(({ op_key }) => op_key),
            preview_hash: JSON.stringify(selected ?? ops.map(({ op_key }) => op_key)),
            operations: ops.filter(({ op_key }) => !selected || selected.includes(op_key)),
          }
        : undefined,
    }),
  );
}

beforeEach(() => {
  hooks.drafts.mockReset().mockReturnValue({ data: [] });
  hooks.preview.mockReset();
  mockPreview(operations);
  hooks.mutate.mockReset().mockResolvedValue(undefined);
  hooks.mutationState.mockReset().mockReturnValue({});
  hooks.tasks.mockReset().mockReturnValue({ data: { tasks: [], states: [] } });
  hooks.catalog.mockReset().mockReturnValue({ data: { projects: [], directions: [] } });
});

afterEach(() => vi.useRealTimers());

it("counts active proposals and separates expired or decided drafts while navigating", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
  const past = {
    ...draft,
    id: "past",
    title: "Expired proposal",
    expires_at: "2020-01-01T00:00:00Z",
    agent_member_id: "missing",
    ops_total: 1,
  };
  const stale = { ...draft, id: "stale", title: "Review changed plan", status: "stale" };
  const decided = {
    ...draft,
    id: "done",
    title: "Finished review",
    status: "confirmed",
    ops_applied: 1,
    ops_skipped: 1,
  };
  hooks.drafts.mockReturnValue({ data: [draft, stale, past, decided] });
  const back = vi.fn();
  function Inbox() {
    const [opened, open] = React.useState(false);
    return opened ? (
      <TimeDrafts
        data={data}
        onBack={() => {
          back();
          open(false);
        }}
      />
    ) : (
      <DraftInboxEntry data={data} onOpen={() => open(true)} />
    );
  }
  const { user } = show(<Inbox />);
  await user.click(screen.getByRole("button", { name: "Drafts · 2" }));
  const filter = within(screen.getByRole("group", { name: "Draft status filter" }));
  const awaiting = filter.getByRole("button", { name: "Awaiting me" });
  const decidedFilter = filter.getByRole("button", { name: "Decided" });
  expect(awaiting).toHaveAttribute("aria-pressed", "true");
  expect(awaiting).toHaveClass("bg-secondary");
  expect(decidedFilter).toHaveAttribute("aria-pressed", "false");
  expect(decidedFilter).not.toHaveClass("bg-secondary");
  expect(
    screen.getByRole("button", { name: /Review changed plan.*Changed since proposal.*Until/ }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: /Clean up agenda Orbit helper · 2 changes Awaiting review · Until/,
    }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: /Expired proposal/ })).not.toBeInTheDocument();
  expect(screen.queryByText("No proposals need your review.")).toBeNull();

  await user.click(decidedFilter);
  expect(decidedFilter).toHaveAttribute("aria-pressed", "true");
  expect(decidedFilter).toHaveClass("bg-secondary");
  expect(awaiting).toHaveAttribute("aria-pressed", "false");
  expect(awaiting).not.toHaveClass("bg-secondary");
  expect(
    screen.getByRole("button", { name: "Expired proposal Assistant · 1 change Expired" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: /Clean up agenda/ })).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Finished review Orbit helper · 2 changes Confirmed" }),
  );
  expect(screen.getByRole("heading", { name: "Finished review" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Applied: 1 · Skipped: 1");
  expect(screen.queryByRole("button", { name: "Reject…" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Back to drafts" }));
  await user.click(screen.getByRole("button", { name: "All" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  await user.click(screen.getByRole("button", { name: "Back to inbox" }));
  expect(screen.getByRole("button", { name: "Drafts · 2" })).toBeVisible();
});

it("recovers from a deep link to an unavailable draft and shows filter-specific empty states", async () => {
  hooks.drafts.mockReturnValueOnce({ data: undefined });
  const { user, refresh } = show(<TimeDrafts data={data} initialId="missing" onBack={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Back to inbox" })).toBeVisible();
  const retry = vi.fn(() => hooks.drafts.mockReturnValue({ data: [] }));
  hooks.drafts.mockReturnValue({ isPending: true });
  refresh();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  hooks.drafts.mockReturnValue({ isError: true, refetch: retry });
  refresh();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load drafts.");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  refresh();
  expect(screen.getByRole("status")).toHaveTextContent("This draft is unavailable.");
  expect(screen.queryByRole("button", { name: "Back to inbox" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to drafts" }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByText("No proposals need your review.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Decided" }));
  expect(screen.getByText("No drafts to show.")).toBeVisible();
});

it("keeps the inbox entry hidden without an active agent or draft history", () => {
  const inactive = {
    ...data,
    members: data.members.map((member): TimeWorkspace["me"] =>
      member.kind === "agent" ? { ...member, status: "disabled" } : member,
    ),
  };
  hooks.drafts.mockReturnValue({ isPending: true });
  const { refresh } = show(<DraftInboxEntry data={inactive} onOpen={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Drafts" })).not.toBeInTheDocument();
  refresh(<DraftInboxEntry data={data} onOpen={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Drafts" })).toBeVisible();
  hooks.drafts.mockReturnValue({ data: [{ ...draft, status: "rejected" }] });
  refresh(<DraftInboxEntry data={inactive} onOpen={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Drafts" })).toBeVisible();
});

it.each([
  ["guest", "proposed", "2090-02-08T00:00:00Z", "Awaiting review", false],
  ["member", "stale", "2090-02-08T00:00:00Z", "Changed since proposal", true],
  ["member", "proposed", "2020-02-08T00:00:00Z", "Expired", false],
] as const)(
  "limits decisions for a %s reviewing a %s draft expiring %s",
  async (role, status, expires_at, state, canReject) => {
    vi.setSystemTime(new Date("2020-02-08T00:00:00Z"));
    const { user } = show(
      <DraftReview
        data={{ ...data, me: { ...data.me, role } }}
        draft={{ ...draft, status, expires_at }}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByText(new RegExp(`^${state} · Until`))).toBeVisible();
    expect(screen.getByRole("heading", { name: "Edit task" })).toBeVisible();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    if (canReject) {
      expect(screen.getByRole("button", { name: /Confirm selected/ })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Reject…" }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    } else {
      expect(
        screen.queryByRole("button", { name: /Confirm selected|Reject/ }),
      ).not.toBeInTheDocument();
    }
    expect(hooks.mutate).not.toHaveBeenCalled();
  },
);

it("formats proposed changes as the relationships and values being reviewed", () => {
  hooks.catalog.mockReturnValue({
    data: {
      projects: [{ id: "fruit", name: "Orchard" }],
      directions: [{ id: "spring", name: "Spring" }],
    },
  });
  hooks.tasks.mockReturnValue({
    data: {
      tasks: [
        { id: "prune", team_id: "garden", title: "Prune apples", number: 9 },
        { id: "archived", team_id: "removed-team", title: "Past cleanup", number: 11 },
      ],
      states: [{ id: "ready", name: "Ready" }],
    },
  });
  const create = {
    ...operations[0],
    op_key: "new",
    op_type: "task.create",
    args: { title: "Water seedlings" },
  };
  const plan: DraftPreviewOperation = {
    ...operations[0],
    op_key: "slot",
    op_type: "plan.update",
    depends_on: ["new"],
    current: {
      title: "Walkthrough",
      plan_date: "2026-03-08",
      time_mode: "date_only",
      kind: "task",
      priority: -1,
      priority_override: 0,
      note: "timed",
      team_id: "missing",
      project_id: "missing",
      direction_id: "missing",
      state_id: "missing",
      task_id: "missing",
      parent_task_id: "archived",
      due_date: 2026,
      estimate: 2,
      start_at: 2026,
      end_at: "2026-03-08T08:15:00Z",
    },
    base_snapshot: { note: "Earlier", priority_override: 5, time_mode: "all_day" },
    args: {
      patch: {
        team_id: "garden",
        project_id: "fruit",
        direction_id: "spring",
        state_id: "ready",
        task_id: "$new",
        parent_task_id: "prune",
        assignee_member_id: "member",
        delegate_member_id: "missing",
        time_mode: "timed",
        kind: "meeting",
        priority: 2,
        priority_override: 4,
        plan_date: "unrecognized date",
        due_date: "2026-03-09",
        start_at: "2026-03-08T07:15:00Z",
        end_at: "bad timestamp",
        starts_at: "2026-03-08T07:45:00Z",
        estimate: 45,
        note: null,
        notes: "2026-03-08T07:15:00Z",
        location: "",
        custom_metadata: { location: "Garden" },
        flags: [true, false],
      },
    },
  };
  const anonymousTrash = { ...operations[1], current: {}, base_snapshot: {} };
  mockPreview([create, plan, anonymousTrash]);
  show(
    <DraftReview
      data={{ ...data, settings: { ...data.settings, time_zone: "America/New_York" } }}
      draft={{ ...draft, sponsor_member_id: "member", rationale: "Keep both changes together." }}
      onBack={vi.fn()}
    />,
  );
  expect(screen.getByText("Orbit helper · Sponsor: Ana")).toBeVisible();
  expect(screen.getByText("Keep both changes together.")).toBeVisible();
  const [created, edited, removed] = screen.getAllByRole("listitem").map((row) => within(row));
  expect(created.getByText("Water seedlings")).toBeVisible();
  expect(created.getByText("1.")).toBeVisible();
  expect(created.queryByText(/^Before$|^After$|^Requires:/)).toBeNull();
  expect(created.queryByText("Review carefully")).toBeNull();
  expect(edited.getByText("Walkthrough · 2026-03-08", { selector: "p" })).toBeVisible();
  expect(edited.getByText("2.")).toBeVisible();
  expect(edited.getByText("Requires: 1. Create task")).toBeVisible();
  expect(edited.queryByText("Pending", { exact: true })).toBeNull();
  expect(removed.getByText("Review carefully")).toBeVisible();
  expect(removed.getByText("Existing record")).toBeVisible();
  const fields = new Map(
    edited
      .getAllByText(/./, { selector: "dt" })
      .map((label) => [label.textContent, label.parentElement!]),
  );
  const field = (name: string) => within(fields.get(name)!);
  const side = (name: string, label: "Before" | "After") =>
    within(field(name).getByText(label, { exact: true }).parentElement!);
  for (const [label, expected] of [
    ["Team", "Garden"],
    ["Project", "Orchard"],
    ["Direction", "Spring"],
    ["Status", "Ready"],
    ["Task", "1. Create task"],
    ["Parent task", "G-9 · Prune apples"],
    ["Assignee", "Ana"],
    ["Delegate", "Unavailable"],
    ["Priority", "High"],
    ["Due date", "Mar 9, 2026"],
    ["Start", "Mar 8, 2026, 3:15 AM"],
    ["End", "bad timestamp"],
    ["Estimate", "45"],
    ["custom metadata", /"location": "Garden"/],
    ["flags", "Yes, No"],
  ] as const) {
    expect(side(label, "After").getByText(expected)).toBeInTheDocument();
  }
  expect(side("Type", "Before").getByText("Task")).toBeInTheDocument();
  expect(side("Type", "After").getByText("Meeting")).toBeInTheDocument();
  expect(side("Parent task", "Before").getByText("archived · Past cleanup")).toBeInTheDocument();
  expect(side("Estimate", "Before").getByText("2")).toBeInTheDocument();
  expect(side("Due date", "Before").getByText("2026")).toBeInTheDocument();
  expect(side("Start", "Before").getByText("2026")).toBeInTheDocument();
  expect(side("End", "Before").getByText("Mar 8, 2026, 4:15 AM")).toBeInTheDocument();
  expect(side("Notes", "After").getByText("2026-03-08T07:15:00Z")).toBeInTheDocument();
  expect(side("Place or link", "Before").getByText("Empty")).toBeInTheDocument();
  expect(side("Place or link", "After").getByText("Empty")).toBeInTheDocument();
  expect(field("Time mode").getByText("No time")).toBeInTheDocument();
  expect(field("Time mode").getByText("At a time")).toBeInTheDocument();
  expect(field("Time mode").getByText("Assistant saw: All day")).toBeInTheDocument();
  expect(field("Priority").getByText("-1")).toBeInTheDocument();
  expect(field("Slot priority").getByText("None")).toBeInTheDocument();
  expect(field("Slot priority").getByText("Low")).toBeInTheDocument();
  expect(field("Slot priority").getByText("Assistant saw: 5")).toBeInTheDocument();
  expect(field("Planned date").getByText("unrecognized date")).toBeInTheDocument();
  expect(field("Planned date").getByText("Mar 8, 2026")).toBeInTheDocument();
  expect(field("starts at").getByText("Mar 8, 2026, 3:45 AM")).toBeInTheDocument();
  for (const label of ["Team", "Project", "Direction", "Status", "Task"]) {
    expect(side(label, "Before").getByText("Unavailable")).toBeInTheDocument();
  }
  expect(field("Note").getByText("Assistant saw: Earlier")).toBeInTheDocument();
  expect(field("Note").getByText("timed")).toBeInTheDocument();
  expect(field("Note").getByText("Empty")).toBeInTheDocument();
  expect(field("custom metadata").queryByText(/^Assistant saw:/)).toBeNull();
});

it("keeps unfamiliar planning values visible as supplied", () => {
  mockPreview([
    {
      ...operations[0],
      op_type: "plan.update",
      args: {
        priority: "2",
        time_mode: "legacy schedule",
        kind: "legacy kind",
        title: "meeting",
        note: "2026-03-08",
      },
    },
  ]);
  show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);

  for (const [label, expected] of [
    ["Priority", "2"],
    ["Time mode", "legacy schedule"],
    ["Type", "legacy kind"],
    ["Title", "meeting"],
    ["Note", "2026-03-08"],
  ]) {
    const field = within(screen.getByText(label, { selector: "dt" }).parentElement!);
    expect(field.getByText(expected, { exact: true })).toBeVisible();
  }
});

it("removes dependent operations when deselected and refreshes the exact decision preview", async () => {
  const create = { ...operations[0], op_key: "new", op_type: "task.create" };
  const move = { ...operations[0], op_key: "move", op_type: "plan.move", depends_on: ["new"] };
  const unsupported = {
    ...operations[0],
    op_key: "unknown",
    op_type: "unknown",
    depends_on: ["other"],
    status: "pending",
    error_code: null,
  };
  const stale = { ...operations[0], op_key: "stale", op_type: "plan.cancel", status: "stale" };
  const invalid = {
    ...operations[0],
    op_key: "invalid",
    op_type: "task.set_state",
    error_code: "other-error",
  };
  mockPreview([create, move, unsupported, stale, invalid]);
  const { user } = show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);
  const button = (n: number) => screen.getByRole("button", { name: `Confirm selected (${n})` });
  const createCheck = screen.getByRole("checkbox", { name: "Create task" });
  const moveCheck = screen.getByRole("checkbox", { name: "Move slot" });
  expect(screen.getByRole("checkbox", { name: "Unsupported operation" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Cancel slot" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Change task status" })).toBeDisabled();
  expect(screen.getByText("Requires: Unavailable")).toBeVisible();
  expect(screen.getByText("This change could not be applied.")).toBeVisible();
  expect(button(2)).toBeEnabled();
  await user.click(createCheck);
  expect(button(0)).toBeDisabled();
  expect(moveCheck).not.toBeChecked();
  await user.click(moveCheck);
  expect(createCheck).toBeChecked();
  await user.click(moveCheck);
  expect(button(1)).toBeEnabled();
  await user.click(button(1));
  expect(hooks.mutate).toHaveBeenLastCalledWith({
    type: "confirm",
    requestId: expect.any(String),
    preview: {
      draft_id: draft.id,
      revision: 3,
      op_keys: ["new"],
      preview_hash: '["new"]',
      operations: [create],
    },
  });
});

it("blocks confirmation for outdated or failed previews and retries only the affected data", async () => {
  const retryBefore = vi.fn();
  const retryExact = vi.fn();
  const retryTasks = vi.fn();
  const retryCatalog = vi.fn();
  function previewErrors(
    _workspace: string,
    _draft: string,
    _revision: number,
    selected?: string[],
  ) {
    return selected
      ? { isError: true, refetch: retryExact }
      : { data: { op_keys: ["edit", "trash"], operations }, refetch: retryBefore };
  }
  hooks.preview.mockImplementation(previewErrors);
  hooks.tasks.mockReturnValue({ isError: true, refetch: retryTasks });
  hooks.catalog.mockReturnValue({ isError: true, refetch: retryCatalog });
  const { user, refresh } = show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load the draft preview.");
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  for (const retry of [retryBefore, retryExact, retryTasks, retryCatalog])
    expect(retry).toHaveBeenCalledOnce();
  hooks.tasks.mockReturnValue({ isPending: true });
  hooks.catalog.mockReturnValue({ data: { projects: [], directions: [] } });
  mockPreview([operations[0]]);
  refresh();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeDisabled();
  hooks.tasks.mockReturnValue({ data: { tasks: [], states: [] } });
  refresh();
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeEnabled();
});

it("keeps draft fields readable through an independent catalog failure", () => {
  const retryPreview = vi.fn();
  const retryTasks = vi.fn();
  const retryCatalog = vi.fn();
  const op = {
    ...operations[0],
    current: { title: "Walkthrough" },
    args: {
      project_id: "missing-project",
      direction_id: "missing-direction",
      state_id: "missing-state",
      task_id: "missing-task",
    },
  };
  hooks.preview.mockReturnValue({
    data: { operations: [op], op_keys: [op.op_key] },
    refetch: retryPreview,
  });
  hooks.tasks.mockReturnValue({ isPending: true, refetch: retryTasks });
  hooks.catalog.mockReturnValue({ isError: true, refetch: retryCatalog });
  show(
    <DraftReview data={data} draft={{ ...draft, agent_member_id: "removed" }} onBack={vi.fn()} />,
  );

  expect(screen.getByText("Assistant", { exact: true })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.getAllByText("Unavailable", { exact: true })).toHaveLength(4);
  expect(screen.queryByText("Assistant’s explanation")).toBeNull();
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retryCatalog).toHaveBeenCalledOnce();
  expect(retryPreview).toHaveBeenCalledOnce();
  expect(retryTasks).not.toHaveBeenCalled();
});

it.each(["original preview", "tasks", "exact preview", "unused exact preview"] as const)(
  "handles a failed %s without confirming stale data or retrying unrelated reads",
  (source) => {
    const [edit, trash] = operations;
    const baseRows = source === "exact preview" ? [edit, trash] : [edit];
    const retryBefore = vi.fn();
    const retryExact = vi.fn();
    const retryTasks = vi.fn();
    const retryCatalog = vi.fn();
    hooks.preview.mockImplementation((_workspace, _draft, _revision, selected) =>
      selected
        ? {
            data: { operations: [edit], op_keys: [edit.op_key] },
            isError: source === "exact preview" || source === "unused exact preview",
            refetch: retryExact,
          }
        : {
            data: { operations: baseRows, op_keys: baseRows.map(({ op_key }) => op_key) },
            isError: source === "original preview",
            refetch: retryBefore,
          },
    );
    hooks.tasks.mockReturnValue({
      data: { tasks: [], states: [] },
      isError: source === "tasks",
      refetch: retryTasks,
    });
    hooks.catalog.mockReturnValue({
      data: { projects: [], directions: [] },
      refetch: retryCatalog,
    });
    show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);

    const confirm = screen.getByRole("button", { name: "Confirm selected (1)" });
    if (source === "unused exact preview") {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(confirm).toBeEnabled();
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent("Could not load the draft preview.");
      expect(confirm).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(retryBefore).toHaveBeenCalledOnce();
      expect(retryExact).toHaveBeenCalledTimes(source === "exact preview" ? 1 : 0);
      expect(retryTasks).toHaveBeenCalledTimes(source === "tasks" ? 1 : 0);
      expect(retryCatalog).not.toHaveBeenCalled();
    }
    expect(hooks.mutate).not.toHaveBeenCalled();
  },
);

it("does not offer an approval or a rejection while a decision is already being saved", () => {
  hooks.mutationState.mockReturnValue({ isPending: true });
  const { refresh } = show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);
  const confirm = screen.getByRole("button", { name: "Confirm selected (1)" });
  const reject = screen.getByRole("button", { name: "Reject…" });
  expect(confirm).toBeDisabled();
  expect(reject).toBeDisabled();
  hooks.mutationState.mockReturnValue({});
  refresh();
  expect(confirm).toBeEnabled();
  fireEvent.click(reject);
  hooks.mutationState.mockReturnValue({ isPending: true });
  refresh();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Reject draft" })).toBeDisabled();
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it("reports failures on the affected operation and reuses a decision ID for an unchanged preview", async () => {
  hooks.mutate
    .mockRejectedValueOnce(new TimeDraftError("stale_revision", "edit"))
    .mockRejectedValueOnce(new TimeDraftError("PT409"))
    .mockRejectedValueOnce(new Error("network"));
  const { user, refresh } = show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);
  const confirm = (count: number) =>
    screen.getByRole("button", { name: `Confirm selected (${count})` });
  await user.click(confirm(1));
  const [edit] = screen.getAllByRole("listitem");
  expect(within(edit).getByRole("alert")).toHaveTextContent(
    "This record changed after the proposal.",
  );
  expect(
    screen.getByText("This draft changed. Look over the new preview before trying again."),
  ).toBeVisible();
  const first = hooks.mutate.mock.lastCall?.[0].requestId;
  fireEvent.click(confirm(1));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This draft changed. Look over the new preview before trying again.",
  );
  await user.click(confirm(1));
  expect(screen.getByRole("alert")).toHaveTextContent("The decision could not be saved.");
  expect(hooks.mutate.mock.lastCall?.[0].requestId).toBe(first);
  await user.click(screen.getByRole("checkbox", { name: "Move task to trash" }));
  expect(screen.getByText("Review carefully")).toBeVisible();
  await user.click(confirm(2));
  expect(hooks.mutate.mock.lastCall?.[0].requestId).not.toBe(first);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  refresh(
    <DraftReview
      data={data}
      draft={{
        ...draft,
        status: "confirmed",
        ops_applied: 2,
        ops_skipped: 0,
        decision_note: "Applied after review.",
      }}
      onBack={vi.fn()}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Applied: 2 · Skipped: 0");
  expect(screen.getByText("Applied after review.", { selector: "p" })).toBeVisible();
});

it("uses the member deadline zone in both the inbox and the review", async () => {
  const zoned = { ...data, settings: { ...data.settings, time_zone: "America/New_York" } };
  const proposal = { ...draft, expires_at: "2090-02-08T03:30:00Z" };
  hooks.drafts.mockReturnValue({ data: [proposal] });
  const { user } = show(<TimeDrafts data={zoned} onBack={vi.fn()} />);
  const row = screen.getByRole("button", { name: /Feb 7, 2090, 10:30 PM/ });
  await user.click(row);
  expect(screen.getByText(/Feb 7, 2090, 10:30 PM/)).toBeVisible();
});

it("obtains a fresh preview when equal-sized operation sets contain different keys", () => {
  const [edit] = operations;
  const added = { ...edit, op_key: "added" };
  const before = {
    draft_id: draft.id,
    revision: draft.revision,
    op_keys: [edit.op_key, "old"],
    operations: [edit, added],
    preview_hash: "old-preview",
  };
  const correct = {
    ...before,
    op_keys: [edit.op_key, added.op_key],
    operations: [{ ...edit, current: { title: "Latest saved task title" } }, added],
    preview_hash: "exact-preview",
  };
  hooks.preview.mockImplementation((_workspace, _id, _revision, selected, enabled) =>
    selected ? { data: enabled ? correct : undefined } : { data: before },
  );
  show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);

  const first = within(screen.getAllByRole("listitem")[0]);
  const title = within(first.getByText("Title", { selector: "dt" }).parentElement!);
  expect(title.getByText("Latest saved task title")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirm selected (2)" }));
  expect(hooks.mutate.mock.lastCall?.[0]).toEqual({
    type: "confirm",
    preview: correct,
    requestId: expect.any(String),
  });
});

it("requests an exact preview only for permitted, nonempty changes to the selection", () => {
  const [edit, trash] = operations;
  let baseRows: DraftPreviewOperation[] | undefined;
  const fetchExact = vi.fn();
  hooks.preview.mockImplementation((_workspace, _id, _revision, selected, enabled) => {
    if (selected === undefined) {
      return baseRows
        ? { data: { operations: baseRows, op_keys: baseRows.map(({ op_key }) => op_key) } }
        : { isPending: true };
    }
    if (!enabled) return {};
    fetchExact(selected);
    return {
      data: {
        operations: baseRows?.filter(({ op_key }) => selected.includes(op_key)),
        op_keys: selected,
      },
    };
  });
  const review = (workspace = data) => (
    <DraftReview data={workspace} draft={draft} onBack={vi.fn()} />
  );
  const { refresh } = show(review());
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(screen.getByRole("button", { name: "Confirm selected (0)" })).toBeDisabled();
  expect(fetchExact).not.toHaveBeenCalled();

  baseRows = [edit];
  refresh();
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeEnabled();
  expect(fetchExact).not.toHaveBeenCalled();

  baseRows = [edit, trash];
  refresh();
  expect(screen.getByRole("button", { name: "Confirm selected (1)" })).toBeEnabled();
  expect(fetchExact).toHaveBeenLastCalledWith([edit.op_key]);

  fetchExact.mockClear();
  refresh(review({ ...data, me: { ...data.me, role: "guest" } }));
  expect(screen.queryByRole("button", { name: /Confirm selected/ })).toBeNull();
  expect(fetchExact).not.toHaveBeenCalled();

  refresh(review());
  fetchExact.mockClear();
  fireEvent.click(screen.getByRole("checkbox", { name: "Edit task" }));
  expect(screen.getByRole("button", { name: "Confirm selected (0)" })).toBeDisabled();
  expect(fetchExact).not.toHaveBeenCalled();
  baseRows = [];
  refresh();
  expect(screen.getByRole("button", { name: "Confirm selected (0)" })).toBeDisabled();
});

it("rejects a malformed preview when the original has duplicate operation keys", () => {
  const [edit] = operations;
  mockPreview([edit, { ...edit, args: { title: "A different change under the same key" } }]);
  show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);

  const confirm = screen.getByRole("button", { name: "Confirm selected (2)" });
  expect(confirm).toBeDisabled();
  fireEvent.click(confirm);
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it.each([
  "different operation",
  "duplicate operation",
  "omitted operation",
  "extra operation key",
  "different operation row",
  "duplicate operation row",
  "omitted operation row",
  "extra operation row",
  "stale operation",
  "validation error",
  "fetching",
] as const)("blocks a confirmation when the selected preview has a %s", (problem) => {
  const [edit, trash] = operations;
  const added = { ...edit, op_key: "added" };
  const before = {
    op_keys: [edit.op_key, added.op_key, trash.op_key],
    operations: [edit, added, trash],
  };
  const extraKeys = {
    "different operation": ["other"],
    "duplicate operation": [edit.op_key],
    "omitted operation": [],
    "extra operation key": [added.op_key, "other"],
  };
  const extraRows = {
    "different operation row": [{ ...added, op_key: "other" }],
    "duplicate operation row": [edit],
    "omitted operation row": [],
    "extra operation row": [added, { ...added, op_key: "other" }],
  };
  const exact = {
    op_keys: [
      edit.op_key,
      ...(problem in extraKeys ? extraKeys[problem as keyof typeof extraKeys] : [added.op_key]),
    ],
    operations: [
      {
        ...edit,
        status: problem === "stale operation" ? "stale" : edit.status,
        error_code: problem === "validation error" ? "conflict" : edit.error_code,
      },
      ...(problem in extraRows ? extraRows[problem as keyof typeof extraRows] : [added]),
    ],
  };
  hooks.preview.mockImplementation((_workspace, _id, _revision, selected) =>
    selected ? { data: exact, isFetching: problem === "fetching" } : { data: before },
  );
  show(<DraftReview data={data} draft={draft} onBack={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Confirm selected (2)" })).toBeDisabled();
  const edited = within(screen.getAllByRole("listitem")[0]);
  if (problem === "stale operation") expect(edited.getByText("Changed")).toBeVisible();
  if (problem === "validation error") {
    expect(edited.getByText("Pending")).toBeVisible();
    expect(edited.getByText("This change could not be applied.")).not.toHaveAttribute("role");
  }
  expect(hooks.mutate).not.toHaveBeenCalled();
});
