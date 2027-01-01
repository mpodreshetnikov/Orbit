import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimeNotice } from "@/hooks/use-time-notices";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TimeInbox } from "./time-inbox";

const hooks = vi.hoisted(() => ({
  list: vi.fn(),
  mutate: vi.fn(),
  count: vi.fn(),
  preferences: vi.fn(),
  mutation: vi.fn(),
}));
vi.mock("@/hooks/use-time-notices", () => ({
  useTimeNotices: hooks.list,
  useTimeNoticeCount: hooks.count,
  useTimeNoticeSettings: hooks.preferences,
  useTimeNoticeMutation: hooks.mutation,
}));
vi.mock("./time-drafts", () => ({
  DraftInboxEntry: ({ onOpen }: { onOpen: () => void }) => (
    <button onClick={onOpen}>Review test drafts</button>
  ),
  TimeDrafts: ({ initialId, onBack }: { initialId?: string; onBack: () => void }) => (
    <>
      <p>{initialId ?? "All test drafts"}</p>
      <button onClick={onBack}>Return from test drafts</button>
    </>
  ),
}));
const plan = "1c6754c7-fc1c-4c33-8592-8d817b719c7f";
const reminder: TimeNotice = {
  id: "notice",
  type: "plan.reminder",
  entity_id: plan,
  count: 1,
  priority: "important",
  class: "transient",
  created_at: "2028-02-29T09:30:00Z",
  updated_at: "2028-02-29T09:30:00Z",
  expires_at: "2028-02-29T10:00:00Z",
  resolved_at: null,
  snoozed_until: null,
  read_at: null,
  payload: {
    title: "Water the garden",
    plan_date: "2028-02-29",
    starts_at: "2028-02-29T10:00:00Z",
  },
};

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
    time_zone: "Europe/Berlin",
    member_id: "member",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: null,
  },
  members: [],
  teams: [],
  links: [],
  candidates: [],
};
it("opens an unread plan reminder on its scheduled day and marks it as read", async () => {
  hooks.list.mockReturnValue({ data: { pages: [[reminder]] } });
  const navigate = vi.fn();
  const opened = vi.fn();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TimeInbox data={data} open onOpenChange={opened} onNavigate={navigate} />
    </NextIntlClientProvider>,
  );
  const dialog = within(screen.getByRole("dialog", { name: "Inbox" }));
  expect(dialog.getByRole("heading", { name: "Now" })).toBeVisible();
  await userEvent.click(dialog.getByRole("link", { name: "Water the garden" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "read", ids: ["notice"] });
  expect(navigate).toHaveBeenLastCalledWith(`/time?section=planner&plan=${plan}&date=2028-02-29`);
  expect(opened).toHaveBeenLastCalledWith(false);
});

beforeEach(() => {
  vi.setSystemTime(new Date("2028-02-29T09:49:00Z"));
  hooks.list.mockReset().mockReturnValue({ data: { pages: [[]] } });
  hooks.preferences.mockReset().mockReturnValue({ data: { badge: "important" } });
  hooks.count.mockReset().mockReturnValue({ data: 1 });
  hooks.mutation.mockReset().mockReturnValue({ mutate: hooks.mutate });
  hooks.mutate.mockReset();
});

afterEach(() => vi.useRealTimers());

function show(initiallyOpen = true, props: Partial<React.ComponentProps<typeof TimeInbox>> = {}) {
  const navigate = vi.fn();
  function Inbox() {
    const [open, setOpen] = React.useState(initiallyOpen);
    return (
      <TimeInbox data={data} open={open} onOpenChange={setOpen} onNavigate={navigate} {...props} />
    );
  }
  const view = () => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <Inbox />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view());
  return { user: userEvent.setup(), navigate, refresh: () => rerender(view()) };
}

it("deduplicates pages and scopes bulk actions to shown rows outside snooze", async () => {
  const digest: TimeNotice = {
    ...reminder,
    id: "digest",
    type: "plan.morning_digest",
    class: "persistent",
    payload: { planned: 3, overdue: "1" },
    read_at: reminder.created_at,
  };
  const snoozed: TimeNotice = {
    ...reminder,
    id: "snoozed",
    snoozed_until: "2028-02-29T09:54:00Z",
    payload: { title: "Later reminder" },
  };
  const system: TimeNotice = {
    ...reminder,
    id: "test",
    type: "system.test_notification",
    class: "persistent",
    payload: {},
  };
  hooks.list.mockImplementation((_scope, options) => ({
    data: {
      pages: options.important
        ? [[reminder]]
        : [
            [reminder, digest, system],
            [reminder, ...(options.showSnoozed ? [snoozed] : [])],
          ],
    },
  }));
  const { user, navigate } = show();
  const important = screen.getByRole("button", { name: "Important" });
  const all = screen.getByRole("button", { name: "All" });
  expect(important).toHaveAttribute("aria-pressed", "true");
  expect(important).toHaveClass("bg-secondary");
  expect(all).toHaveAttribute("aria-pressed", "false");
  expect(all).not.toHaveClass("bg-secondary");
  expect(screen.queryByRole("heading", { name: "Earlier" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete shown read" })).not.toBeInTheDocument();
  await user.click(all);
  expect(all).toHaveAttribute("aria-pressed", "true");
  expect(all).toHaveClass("bg-secondary");
  expect(important).not.toHaveClass("bg-secondary");
  await user.click(screen.getByRole("checkbox", { name: "Show snoozed" }));
  expect(screen.getAllByRole("link", { name: "Water the garden" })).toHaveLength(1);
  const now = within(screen.getByRole("heading", { name: "Now" }).closest("section")!);
  const earlier = within(screen.getByRole("heading", { name: "Earlier" }).closest("section")!);
  expect(now.getByRole("link", { name: "Water the garden" })).toBeVisible();
  expect(now.getAllByRole("listitem")).toHaveLength(1);
  expect(earlier.getByText("Planned: 3 · Overdue: 1")).toBeVisible();
  expect(earlier.getByText("Time notifications are working in Orbit.")).toBeVisible();
  expect(earlier.getByText(/Snoozed until Feb 29.*10:54 AM/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Mark shown as read" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "read", ids: ["notice", "test"] });
  await user.click(screen.getByRole("button", { name: "Delete shown read" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "delete", ids: ["digest"] });
  const calls = hooks.mutate.mock.calls.length;
  await user.click(screen.getByRole("link", { name: "Morning plan" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(navigate).toHaveBeenLastCalledWith("/time?section=today");
  expect(hooks.mutate).toHaveBeenCalledTimes(calls);
});

it("keeps app badges unchanged until preferences load, then sets or clears them at the right boundary", () => {
  const setAppBadge = vi.fn(async () => {});
  const clearAppBadge = vi.fn(async () => {});
  const originalSet = Object.getOwnPropertyDescriptor(navigator, "setAppBadge");
  const originalClear = Object.getOwnPropertyDescriptor(navigator, "clearAppBadge");
  Object.defineProperties(navigator, {
    setAppBadge: { configurable: true, value: setAppBadge },
    clearAppBadge: { configurable: true, value: clearAppBadge },
  });
  try {
    hooks.preferences.mockReturnValue({});
    hooks.count.mockReturnValue({});
    const { refresh } = show(false);
    expect(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent("Inbox");
    expect(clearAppBadge).not.toHaveBeenCalled();
    hooks.preferences.mockReturnValue({ data: { badge: "important" } });
    refresh();
    expect(clearAppBadge).not.toHaveBeenCalled();

    hooks.count.mockReturnValue({ data: 99 });
    refresh();
    expect(screen.getByRole("button", { name: /Inbox.*99/ })).not.toHaveTextContent("99+");
    expect(setAppBadge).toHaveBeenLastCalledWith(99);
    hooks.count.mockReturnValue({ data: 100 });
    refresh();
    expect(screen.getByRole("button", { name: /Inbox.*100/ })).toHaveTextContent("99+");
    expect(setAppBadge).toHaveBeenLastCalledWith(100);

    hooks.count.mockReturnValue({});
    hooks.preferences.mockReturnValue({ data: { badge: "off" } });
    refresh();
    expect(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent(/^Inbox$/);
    expect(clearAppBadge).toHaveBeenCalledOnce();
    expect(hooks.count).toHaveBeenLastCalledWith(
      { workspaceId: "family", memberId: "member" },
      "off",
    );
  } finally {
    if (originalSet) Object.defineProperty(navigator, "setAppBadge", originalSet);
    else Reflect.deleteProperty(navigator, "setAppBadge");
    if (originalClear) Object.defineProperty(navigator, "clearAppBadge", originalClear);
    else Reflect.deleteProperty(navigator, "clearAppBadge");
  }
});

it("keeps draft review separate from notifications and allows direct links without a decision", () => {
  const draftId = "selected-draft";
  show(true, {
    data: { ...data, members: [data.me, { ...data.me, id: "agent-1", kind: "agent" }] },
    initialDrafts: true,
    initialDraftId: draftId,
  });
  expect(screen.getByRole("dialog", { name: messages.time.drafts.heading })).toBeVisible();
  expect(screen.getByText(draftId)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Return from test drafts" }));
  expect(screen.getByRole("dialog", { name: "Inbox" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review test drafts" }));
  expect(screen.getByRole("dialog", { name: messages.time.drafts.heading })).toBeVisible();
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it("keeps completed transient notices in Earlier and restores the important filter", () => {
  hooks.list.mockReturnValue({
    data: {
      pages: [
        [
          {
            ...reminder,
            resolved_at: reminder.created_at,
            read_at: reminder.created_at,
          },
        ],
      ],
    },
  });
  show(true, { data: { ...data, members: [data.me] } });
  expect(screen.queryByRole("heading", { name: "Now" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Earlier" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Mark shown as read" })).toBeNull();
  expect(screen.getByRole("button", { name: "Delete shown read" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Review test drafts" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(hooks.list).toHaveBeenLastCalledWith(
    { workspaceId: "family", memberId: "member" },
    { important: false, showSnoozed: false },
  );
  fireEvent.click(screen.getByRole("button", { name: "Important" }));
  expect(screen.getByRole("button", { name: "Important" })).toHaveAttribute("aria-pressed", "true");
  expect(hooks.list).toHaveBeenLastCalledWith(
    { workspaceId: "family", memberId: "member" },
    { important: true, showSnoozed: false },
  );
});

it("limits snooze choices to before expiry and applies keyboard actions to the focused notice", async () => {
  const read = {
    ...reminder,
    id: "read",
    read_at: reminder.created_at,
    payload: { ...(reminder.payload as object), title: "Read reminder" },
  };
  hooks.list.mockReturnValue({ data: { pages: [[reminder, read]] } });
  const { user } = show();
  const link = screen.getByRole("link", { name: "Water the garden" });
  link.focus();
  await user.keyboard("{ArrowDown}");
  expect(hooks.mutate).not.toHaveBeenCalled();
  await user.keyboard("u");
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "read", ids: ["notice"] });
  screen.getByRole("link", { name: "Read reminder" }).focus();
  await user.keyboard("U");
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "unread", ids: ["read"] });
  await user.keyboard("{Backspace}");
  expect(hooks.mutate.mock.calls).toEqual([
    [{ type: "read", ids: ["notice"] }],
    [{ type: "unread", ids: ["read"] }],
    [{ type: "delete", ids: ["read"] }],
  ]);
  await user.click(screen.getByRole("button", { name: "Actions for Water the garden" }));
  expect(screen.getByRole("menuitem", { name: "Snooze for 10 minutes" })).toBeEnabled();
  expect(screen.queryByRole("menuitem", { name: "Snooze for an hour" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Snooze for a day" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Snooze for 5 minutes" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({
    type: "snooze",
    ids: ["notice"],
    until: "2028-02-29T09:54:00.000Z",
  });
  await user.click(screen.getByRole("button", { name: "Actions for Read reminder" }));
  await user.click(screen.getByRole("menuitem", { name: "Mark as unread" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "unread", ids: ["read"] });
});

it("shows timer context and fallback notice titles without exposing malformed planner links", async () => {
  const rows: TimeNotice[] = [
    { ...reminder, id: "timer", type: "timer.forgotten", payload: { title: "Writing" } },
    {
      ...reminder,
      id: "invalid",
      entity_id: "bad",
      payload: { title: "  ", starts_at: "invalid" },
    },
    { ...reminder, id: "digest", type: "plan.morning_digest", payload: [] },
    { ...reminder, id: "unknown", type: "other", payload: null },
  ];
  hooks.list.mockReturnValue({ data: { pages: [rows] } });
  const { user, navigate } = show();
  expect(screen.getByRole("link", { name: messages.time.inbox.forgottenTimer })).toHaveAttribute(
    "href",
    "/time?section=today",
  );
  expect(screen.getByText("Writing")).toBeVisible();
  expect(screen.getByText("Plan reminder")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Plan reminder" })).not.toBeInTheDocument();
  expect(screen.getByText("Planned: 0 · Overdue: 0")).toBeVisible();
  expect(screen.getByText("Notification")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: `Actions for ${messages.time.inbox.forgottenTimer}` }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Open" }));
  expect(navigate).toHaveBeenLastCalledWith("/time?section=today");
  expect(hooks.mutate).toHaveBeenLastCalledWith({ type: "read", ids: ["timer"] });
});

it("handles paging and keeps settings failures separate from notice-list failures", async () => {
  const next = vi.fn(() => hooks.list.mockReturnValue({ data: { pages: [[reminder]] } }));
  const retry = vi.fn(() =>
    hooks.list.mockReturnValue({ data: { pages: [[]] }, hasNextPage: true, fetchNextPage: next }),
  );
  hooks.list.mockReturnValue({ isPending: true });
  const { user, refresh } = show();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByText("You’re all caught up.")).not.toBeInTheDocument();
  hooks.list.mockReturnValue({ isError: true, refetch: retry });
  refresh();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load notifications.");
  expect(screen.queryByText("You’re all caught up.")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  refresh();
  expect(screen.getByText("You’re all caught up.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Load more" }));
  refresh();
  expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Water the garden" })).toBeVisible();
  expect(screen.queryByText("You’re all caught up.")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  hooks.mutation.mockReturnValue({ isPending: true, isError: true, mutate: hooks.mutate });
  refresh();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not save this notification change.");
  expect(screen.getByRole("button", { name: "Mark shown as read" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("link", { name: "Water the garden" }), { key: "Backspace" });
  expect(hooks.mutate).not.toHaveBeenCalled();
  const retrySettings = vi.fn(() => hooks.preferences.mockReturnValue({ isPending: true }));
  hooks.preferences.mockReturnValue({ isError: true, refetch: retrySettings });
  await user.click(screen.getByRole("button", { name: "Notification settings" }));
  expect(screen.getByRole("dialog", { name: "Notification settings" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load notifications.");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  refresh();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  await user.click(screen.getByRole("button", { name: "Back to inbox" }));
  expect(screen.getByRole("dialog", { name: "Inbox" })).toBeVisible();
});

it("shows a capped count in the Inbox button and hides the badge when turned off", () => {
  hooks.count.mockReturnValue({ data: 135 });
  const { refresh } = show(false);
  expect(screen.getByRole("button", { name: /Inbox.*135/ })).toHaveTextContent("99+");
  hooks.preferences.mockReturnValue({ data: { badge: "off" } });
  refresh();
  expect(screen.getByRole("button", { name: "Inbox" })).toHaveTextContent(/^Inbox$/);
});

it("keeps snoozed reminders in Earlier and labels only unread notices as unread", () => {
  const snoozedUntil = "2028-02-29T09:54:00Z";
  const unread = { ...reminder, snoozed_until: snoozedUntil };
  const read = {
    ...unread,
    id: "read",
    read_at: reminder.created_at,
    payload: { ...(unread.payload as object), title: "Prune roses" },
  };
  hooks.list.mockImplementation((_scope, options) => ({
    data: { pages: [options.showSnoozed ? [unread, read] : []] },
  }));
  show();
  expect(screen.getByText("You’re all caught up.")).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Show snoozed" }));

  expect(screen.queryByRole("heading", { name: "Now" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Earlier" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Mark shown as read" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete shown read" })).not.toBeInTheDocument();
  const [unreadRow, readRow] = screen.getAllByRole("listitem");
  expect(within(unreadRow).getByRole("link", { name: "Water the garden" })).toBeVisible();
  expect(unreadRow).toHaveTextContent(/Snoozed until Feb 29, 10:54 AM · Unread$/);
  expect(within(readRow).getByRole("link", { name: "Prune roses" })).toBeVisible();
  expect(readRow).toHaveTextContent(/Snoozed until Feb 29, 10:54 AM$/);
  expect(unreadRow).toHaveClass("bg-teal-50/60");
  expect(readRow).not.toHaveClass("bg-teal-50/60");

  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Prune roses" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete notification" }));
  expect(hooks.mutate).toHaveBeenCalledExactlyOnceWith({ type: "delete", ids: [read.id] });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("displays only usable reminder fields and preserves the workspace time zone", () => {
  const valid = {
    ...reminder,
    payload: { title: "Water the garden", project: "Orchard", starts_at: "2028-02-29T10:00:00Z" },
  };
  const malformed = {
    ...reminder,
    id: "malformed",
    payload: { title: 23, project: 42, starts_at: 2028 },
  };
  const projectOnly = {
    ...reminder,
    id: "project-only",
    payload: { title: "Plant roses", project: "Backyard", starts_at: "someday" },
  };
  const timer = { ...reminder, id: "timer", type: "timer.midnight", payload: { title: 42 } };
  const test = {
    ...reminder,
    id: "test",
    type: "system.test_notification",
    payload: { title: "Internal test" },
  };
  const generic = { ...reminder, id: "generic", type: "system.unrecognized", payload: {} };
  hooks.list.mockReturnValue({
    data: { pages: [[valid, malformed, projectOnly, timer, test, generic]] },
  });
  show();
  const rows = screen.getAllByRole("listitem");
  expect(
    within(rows[0]).getByText("Orchard · Feb 29, 11:00 AM", { exact: true, selector: "p" }),
  ).toBeVisible();
  expect(within(rows[1]).getByText("Plan reminder", { exact: true })).toBeVisible();
  expect(rows[1]).not.toHaveTextContent(/23|42|Invalid Date|Jan 1/);
  expect(within(rows[2]).getByText("Backyard", { exact: true })).toBeVisible();
  expect(
    within(rows[3]).getByRole("link", { name: messages.time.inbox.midnightTimer }),
  ).toBeVisible();
  expect(rows[3]).not.toHaveTextContent("42");
  expect(within(rows[4]).getByText(messages.time.inbox.testTitle, { exact: true })).toBeVisible();
  expect(within(rows[4]).getByText(messages.time.inbox.testHint, { exact: true })).toBeVisible();
  expect(rows[4]).not.toHaveTextContent("Internal test");
  expect(within(rows[5]).getByText(messages.time.inbox.notice, { exact: true })).toBeVisible();
  expect(
    within(rows[5]).queryByText(messages.time.inbox.testHint, { exact: true }),
  ).not.toBeInTheDocument();
});

it("leaves modified reminder links to the browser and handles plain clicks in the inbox", () => {
  hooks.list.mockReturnValue({ data: { pages: [[reminder]] } });
  const { navigate } = show();
  const link = screen.getByRole("link", { name: "Water the garden" });
  const prevented: boolean[] = [];
  const suppressNavigation = (event: MouseEvent) => {
    prevented.push(event.defaultPrevented);
    event.preventDefault();
  };
  document.addEventListener("click", suppressNavigation);
  try {
    for (const modifier of ["metaKey", "ctrlKey", "altKey", "shiftKey"]) {
      fireEvent.click(link, { [modifier]: true });
    }
    expect(prevented).toEqual([false, false, false, false]);
    expect(hooks.mutate).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Inbox" })).toBeVisible();

    fireEvent.click(link);
    expect(prevented).toEqual([false, false, false, false, true]);
    expect(hooks.mutate).toHaveBeenCalledExactlyOnceWith({ type: "read", ids: [reminder.id] });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      `/time?section=planner&plan=${plan}&date=2028-02-29`,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  } finally {
    document.removeEventListener("click", suppressNavigation);
  }
});

it("rechecks the expiry when the user selects a snooze option", () => {
  hooks.list.mockReturnValue({ data: { pages: [[reminder]] } });
  const { refresh } = show();
  const menu = screen.getByRole("button", { name: "Actions for Water the garden" });
  fireEvent.keyDown(menu, { key: "Enter" });
  const fiveMinutes = screen.getByRole("menuitem", { name: "Snooze for 5 minutes" });
  vi.setSystemTime(new Date("2028-02-29T09:56:00Z"));
  fireEvent.click(fiveMinutes);
  expect(hooks.mutate).not.toHaveBeenCalled();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  refresh();
  fireEvent.keyDown(menu, { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: "Snooze for 5 minutes" })).not.toBeInTheDocument();
});
