import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimeNotice } from "@/hooks/use-time-notices";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TimeInbox } from "./time-inbox";

const hooks = vi.hoisted(() => ({ list: vi.fn(), mutate: vi.fn() }));
vi.mock("@/hooks/use-time-notices", () => ({
  useTimeNotices: hooks.list,
  useTimeNoticeCount: () => ({ data: 1 }),
  useTimeNoticeSettings: () => ({ data: { badge: "important" } }),
  useTimeNoticeMutation: () => ({ mutate: hooks.mutate }),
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

it("opens an unread plan reminder on its scheduled day and marks it as read", async () => {
  hooks.list.mockReturnValue({ data: { pages: [[reminder]] } });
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
