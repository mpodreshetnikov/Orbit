import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import TimePage from "./page";

const hooks = vi.hoisted(() => ({ useTimeWorkspace: vi.fn(), useTimeMutation: vi.fn() }));
vi.mock("@/hooks/use-time-workspace", () => hooks);

function show(role = "owner", overrides = {}) {
  const me = { id: "m", role, status: "active", display_name: "Ana", handle: "ana", kind: "human" };
  const data = {
    workspace: {
      id: "w",
      name: "Family",
      time_zone: "UTC",
      mode: "family",
      team_creation_policy: "admins",
    },
    me,
    members: [me],
    candidates: [{ email: "ben@example.com" }],
    links: [{ member_id: "m", team_id: "t", team_role: "member" }],
    teams: [{ id: "t", name: "Home", key: "HOME", color_index: 0 }],
    settings: {
      time_zone: null,
      closed_on_top: false,
      show_time_tracking: true,
      default_team_id: "t",
    },
  };
  const mutate = vi.fn((_: unknown, callbacks: { onSuccess?: () => void }) =>
    callbacks.onSuccess?.(),
  );
  hooks.useTimeWorkspace.mockReturnValue({ data: { ...data, ...overrides } });
  hooks.useTimeMutation.mockReturnValue({ mutate, reset: vi.fn() });
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimePage />
    </NextIntlClientProvider>,
  );
  return { user: userEvent.setup(), mutate };
}

describe("Time workspace", () => {
  it("does not mistake loading for a membership denial", () => {
    hooks.useTimeWorkspace.mockReturnValueOnce({ isPending: true });
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByText(/Ask the owner/)).not.toBeInTheDocument();
  });

  it("keeps unavailable teams and identities distinct from addable people", async () => {
    const { user } = show("admin", {
      teams: [{ id: "s", key: "OLD", name: "Old team", archived_at: "2026-01-01", color_index: 1 }],
      members: [
        {
          id: "past",
          display_name: "Helper",
          handle: "helper",
          kind: "agent",
          status: "deactivated",
        },
      ],
      candidates: [],
    });
    expect(screen.getByText(/Archived/)).toBeInTheDocument();
    await user.click(screen.getByText("Old team"));
    expect(screen.getByText("No visible members.")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByText(/@helper/)).toHaveTextContent("Agent · Deactivated");
    await user.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByText("All eligible people have joined.")).toBeVisible();
  });

  it("shows failed preferences separately from an in-flight profile edit", async () => {
    const { user } = show("member", { teams: [] });
    expect(screen.getByText("No teams are available yet.")).toBeVisible();
    hooks.useTimeMutation
      .mockReturnValueOnce({ isPending: true })
      .mockReturnValueOnce({ isError: true });
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Changes were not saved.");
    expect(screen.getByRole("button", { name: "Save preferences" })).toBeEnabled();
  });

  it("retries a failed query without disclosing stale membership", async () => {
    const refetch = vi.fn();
    hooks.useTimeWorkspace.mockReturnValueOnce({ isError: true, refetch });
    const { user } = show();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the workspace");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows a private empty state instead of claiming ownership", () => {
    hooks.useTimeWorkspace.mockReturnValueOnce({ data: null });
    show();
    expect(screen.getByText(/Ask the owner/)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("never exposes candidates or management actions to a member", async () => {
    const { user } = show("member");
    expect(screen.queryByRole("button", { name: "New team" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByText("@ana")).toBeInTheDocument();
    expect(screen.queryByText("ben@example.com")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add member" })).not.toBeInTheDocument();
  });

  it("uses a normalized team key and requires an explicit candidate", async () => {
    const { user, mutate } = show();
    await user.click(screen.getByRole("button", { name: "New team" }));
    await user.type(screen.getByLabelText("Team name"), " Work ");
    await user.type(screen.getByLabelText("Team key"), "work");
    await user.click(screen.getByRole("button", { name: "Create team" }));
    expect(mutate.mock.calls[0][0]).toEqual({ type: "createTeam", key: "WORK", name: "Work" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    await user.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("searchbox"), "unknown");
    expect(dialog.queryByRole("radio")).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Add" })).toBeDisabled();
    await user.clear(dialog.getByRole("searchbox"));
    await user.click(dialog.getByRole("radio", { name: "ben@example.com" }));
    await user.click(dialog.getByRole("button", { name: "Add" }));
    expect(mutate.mock.calls[1][0]).toEqual({ type: "addMember", email: "ben@example.com" });
  });

  it("updates only the current member's preferences and preserves unchanged values", async () => {
    const { user, mutate } = show("member");
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    await user.type(screen.getByLabelText("Display name"), " Smith");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      type: "updateProfile",
      member_id: "m",
      display_name: "Ana Smith",
      handle: "ana",
    });
    await user.click(screen.getByLabelText("Closed tasks first"));
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    expect(mutate.mock.calls[1][0]).toEqual({
      type: "updatePreferences",
      closed_on_top: true,
      show_time_tracking: true,
      time_zone: null,
      default_team_id: "t",
    });
  });
});
