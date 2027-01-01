import React from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeTeamSettings, TimeWorkflowState } from "@/hooks/use-time-process";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { saveTeamProcessLabel, TeamProcessEntry, TeamProcessPanel } from "./team-process";
import { TimeProcessError, type TimeProcessMutation } from "@/hooks/use-time-process";
import { TeamProcessSettings } from "./team-process-settings";
import { TeamProcessWorkflow } from "./team-process-workflow";

type AuthListener = (event: string, session: { user: { id: string } } | null) => void;

const io = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  user: "user" as string | null,
  listeners: new Set<AuthListener>(),
}));

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => "fallback",
    global: { fetch: io.fetch },
  });
  return {
    createClient: () => ({
      from: db.from.bind(db),
      rpc: db.rpc.bind(db),
      auth: {
        getSession: async () => ({
          data: {
            session: io.user && { user: { id: io.user }, access_token: `session-${io.user}` },
          },
        }),
        onAuthStateChange: (listener: AuthListener) => {
          io.listeners.add(listener);
          listener("INITIAL_SESSION", io.user ? { user: { id: io.user } } : null);
          return { data: { subscription: { unsubscribe: () => io.listeners.delete(listener) } } };
        },
      },
    }),
  };
});

const team = { id: "team", name: "Home", key: "HOME", color_index: 0, archived_at: null };
const actor = {
  id: "member",
  kind: "human",
  role: "member",
  status: "active",
  display_name: "Ari",
  handle: "ari",
  email: null,
};
const workspace: TimeWorkspace = {
  workspace: {
    id: "workspace",
    mode: "family",
    name: "Family",
    time_zone: "UTC",
    team_creation_policy: "members",
  },
  me: actor,
  members: [actor],
  settings: {
    member_id: actor.id,
    time_zone: null,
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: team.id,
  },
  candidates: [],
  teams: [team],
  links: [{ team_id: team.id, member_id: actor.id, team_role: "team_admin" }],
};
const startingSettings: TimeTeamSettings = {
  estimate_unit: "minutes",
  subtask_max_depth: 3,
  subtask_close_policy: "ask",
  auto_complete_parent: false,
  auto_start_on_timer: true,
  auto_archive_after_days: 14,
  triage_enabled: false,
  revision: 5,
};
const started: TimeWorkflowState = {
  id: "started",
  name: "In progress",
  type: "started",
  color: "#123456",
  position: 0,
  is_type_default: true,
  is_duplicate_state: false,
  revision: 2,
};
const review: TimeWorkflowState = {
  ...started,
  id: "review",
  name: "Review",
  position: 3,
  is_type_default: false,
};

type Request = { path: string; url: URL; body?: Record<string, unknown>; auth: string | null };

function server(respond?: (path: string) => Response | Promise<Response> | undefined) {
  const requests: Request[] = [];
  const data = { joined: true, settings: { ...startingSettings }, states: [started, review] };

  io.fetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/rest/v1/", "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = new Headers(init?.headers).get("Authorization");
    requests.push({ path, url, body, auth });
    const response = respond?.(path);
    if (response) return response;
    switch (path) {
      case "rpc/time_current_member":
        return Response.json(auth === "Bearer session-user" ? actor.id : "different-member");
      case "rpc/time_is_team_member":
        return Response.json(data.joined);
      case "time_teams":
        return Response.json(data.settings);
      case "time_workflow_states":
        return Response.json(data.states);
      case "time_labels":
      case "time_task_labels":
      case "time_task_relations":
        return Response.json([]);
      case "rpc/time_update_team": {
        const { expected_revision, ...patch } = body.p_patch;
        if (expected_revision !== data.settings.revision) {
          return Response.json({ code: "PT409", message: "stale_revision" }, { status: 409 });
        }
        data.settings = { ...data.settings, ...patch, revision: expected_revision + 1 };
        return new Response(null, { status: 204 });
      }
      case "rpc/time_save_workflow_state": {
        const { id, revision, ...state } = body.p_state;
        const updated = {
          id: id ?? "new",
          revision: (revision ?? 0) + 1,
          is_duplicate_state: false,
          ...state,
        };
        data.states = [
          ...data.states
            .filter((existing) => existing.id !== id)
            .map((existing) =>
              state.is_type_default && state.type === existing.type
                ? { ...existing, is_type_default: false }
                : existing,
            ),
          updated,
        ];
        return Response.json(updated.id);
      }
      default:
        return Response.json({ code: "unexpected_request" }, { status: 500 });
    }
  });
  return { data, requests };
}

function show(initial = workspace, selected: TimeWorkspace["teams"][number] = team) {
  const cache = new QueryClient();
  const element = (data: TimeWorkspace) => (
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TeamProcessEntry data={data} team={selected} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(element(initial));
  const user = userEvent.setup();
  async function open() {
    await user.click(screen.getByRole("button", { name: "Task settings for Home" }));
    return within(await screen.findByRole("dialog", { name: "Team settings · Home" }));
  }
  return { cache, user, open, update: (data: TimeWorkspace) => view.rerender(element(data)) };
}

beforeEach(() => {
  io.user = "user";
  io.fetch.mockReset();
});

describe("Team process settings", () => {
  it("loads RLS-scoped details for a joined team and closes the editor after a role change", async () => {
    const { requests } = server();
    const { open, update, user } = show();
    const dialog = await open();
    expect(await dialog.findByRole("button", { name: "Add state" })).toBeVisible();
    expect(dialog.queryByText(messages.time.process.readOnly)).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Edit Review" }));
    update({ ...workspace, links: [{ ...workspace.links[0], team_role: "member" }] });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const readOnly = await open();
    expect(await readOnly.findByText("Review")).toBeVisible();
    expect(readOnly.getByText(messages.time.process.readOnly)).toBeVisible();
    expect(readOnly.queryByRole("button", { name: "Edit Review" })).not.toBeInTheDocument();
    await user.click(readOnly.getByRole("tab", { name: "Task rules" }));
    expect(readOnly.getByRole("combobox", { name: "Estimate unit" })).toBeDisabled();

    expect(requests.map(({ auth }) => auth)).toEqual(
      Array(requests.length).fill("Bearer session-user"),
    );
    expect(
      requests.find(({ path }) => path === "time_workflow_states")?.url.searchParams.get("team_id"),
    ).toBe("eq.team");
    update({
      ...workspace,
      links: [
        { ...workspace.links[0], member_id: "another" },
        { ...workspace.links[0], team_id: "other" },
      ],
    });
    expect(screen.queryByRole("button", { name: "Task settings for Home" })).toBeNull();
    update({ ...workspace, links: [] });
    expect(
      screen.queryByRole("button", { name: "Task settings for Home" }),
    ).not.toBeInTheDocument();
  });

  it("rejects a stale directory association before reading settings and clears loaded states on sign-out", async () => {
    const { data, requests } = server();
    data.joined = false;
    const { open, user } = show();
    const dialog = await open();
    expect(await dialog.findByRole("alert")).toHaveTextContent("You need an active membership");
    expect(dialog.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(requests.map(({ path }) => path)).toEqual([
      "rpc/time_current_member",
      "rpc/time_is_team_member",
    ]);
    await user.keyboard("{Escape}");
    data.joined = true;
    const reopened = await open();
    expect(await reopened.findByText("Review")).toBeVisible();

    act(() => {
      io.user = null;
      io.listeners.forEach((listen) => listen("SIGNED_OUT", null));
    });
    expect(reopened.queryByText("Review")).not.toBeInTheDocument();
    expect(reopened.getByRole("status")).toHaveTextContent("Loading");
  });

  it("saves only changed team rules with the loaded revision and refreshes the actor's task cache", async () => {
    const { requests } = server();
    const { cache, open, user } = show();
    const tasksKey = ["time-tasks", "user", "workspace", "list"];
    const otherKey = ["time-tasks", "other-user", "workspace", "list"];
    cache.setQueryData(tasksKey, []);
    cache.setQueryData(otherKey, []);
    const dialog = await open();
    await user.click(await dialog.findByRole("tab", { name: "Task rules" }));
    await user.selectOptions(
      dialog.getByRole("combobox", { name: "Estimate unit" }),
      "points_linear",
    );
    expect(dialog.getByText(/Clear existing estimates/)).toBeVisible();
    await user.clear(dialog.getByRole("spinbutton", { name: "Archive closed tasks after (days)" }));
    await user.click(dialog.getByRole("switch", { name: "Complete parent tasks automatically" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByRole("status")).toHaveTextContent("Saved");
    expect(requests.find(({ path }) => path === "rpc/time_update_team")?.body).toEqual({
      p_workspace_id: "workspace",
      p_team_id: "team",
      p_patch: {
        expected_revision: 5,
        estimate_unit: "points_linear",
        auto_archive_after_days: null,
        auto_complete_parent: true,
      },
    });
    expect(cache.getQueryState(tasksKey)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(otherKey)?.isInvalidated).toBe(false);
  });

  it("keeps a stale draft visible until the user loads the current team revision", async () => {
    const { data, requests } = server();
    const { open, user } = show();
    const dialog = await open();
    await user.click(await dialog.findByRole("tab", { name: "Task rules" }));
    await user.selectOptions(
      dialog.getByRole("combobox", { name: "Estimate unit" }),
      "points_linear",
    );
    data.settings = { ...data.settings, revision: 6, estimate_unit: "points_tshirt" };
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("changed while you were editing");
    expect(dialog.getByRole("combobox", { name: "Estimate unit" })).toHaveValue("points_linear");
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Load latest" }));
    expect(dialog.getByRole("combobox", { name: "Estimate unit" })).toHaveValue("points_tshirt");
    await user.selectOptions(dialog.getByRole("combobox", { name: "Estimate unit" }), "minutes");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(data.settings.estimate_unit).toBe("minutes"));
    const updates = requests.filter(({ path }) => path === "rpc/time_update_team");
    expect(updates.map(({ body }) => body?.p_patch)).toEqual([
      { expected_revision: 5, estimate_unit: "points_linear" },
      { expected_revision: 6, estimate_unit: "minutes" },
    ]);
  });

  it("creates the default for an empty type and can promote a versioned state", async () => {
    const { requests } = server();
    const { open, user } = show();
    const dialog = await open();
    await user.click(await dialog.findByRole("button", { name: "Add state" }));
    await user.type(dialog.getByRole("textbox", { name: "State name" }), "Inbox");
    await user.selectOptions(dialog.getByRole("combobox", { name: "State type" }), "triage");
    const defaultSwitch = dialog.getByRole("switch", { name: "Default for this type" });
    expect(defaultSwitch).toBeChecked();
    expect(defaultSwitch).toBeDisabled();
    const workflow = dialog.getByRole("tabpanel", { name: "Workflow" });
    await user.click(within(workflow).getByRole("button", { name: "Save" }));
    const triage = within(dialog.getByRole("region", { name: "Triage" }));
    expect(await triage.findByText("Default")).toBeVisible();

    await dialog.findByRole("button", { name: "Add state" });
    await user.click(dialog.getByRole("button", { name: "Edit Review" }));
    expect(dialog.getByRole("combobox", { name: "State type" })).toBeDisabled();
    await user.click(dialog.getByRole("switch", { name: "Default for this type" }));
    expect(dialog.getByText("This will replace In progress as the default.")).toBeVisible();
    await user.click(within(workflow).getByRole("button", { name: "Save" }));
    const group = within(dialog.getByRole("region", { name: "Started" }));
    await waitFor(() =>
      expect(group.getByText("Review").parentElement).toHaveTextContent("Default"),
    );
    const writes = requests.filter(({ path }) => path === "rpc/time_save_workflow_state");
    expect(writes.map(({ body }) => body?.p_state)).toEqual([
      { type: "triage", name: "Inbox", color: "#0d9488", position: 0, is_type_default: true },
      {
        id: "review",
        revision: 2,
        type: "started",
        name: "Review",
        color: "#123456",
        position: 3,
        is_type_default: true,
      },
    ]);
  });

  it.each(["owner", "admin"] as const)(
    "allows a joined workspace %s to edit with an ordinary team link",
    async (role) => {
      server();
      const { open } = show({
        ...workspace,
        me: { ...actor, role },
        links: [{ ...workspace.links[0], team_role: "member" }],
      });
      const dialog = await open();
      expect(await dialog.findByRole("button", { name: "Add state" })).toBeEnabled();
    },
  );

  it("hides team settings for archived teams and disabled or automated actors", () => {
    const { update } = show();
    const entry = () => screen.queryByRole("button", { name: "Task settings for Home" });
    expect(entry()).toBeVisible();
    update({ ...workspace, me: { ...actor, status: "disabled" } });
    expect(entry()).not.toBeInTheDocument();
    update({ ...workspace, me: { ...actor, kind: "agent" } });
    expect(entry()).not.toBeInTheDocument();
    const archived = { ...team, archived_at: "2026-01-02T00:00:00Z" };
    show({ ...workspace, teams: [archived] }, archived);
    expect(entry()).not.toBeInTheDocument();
  });

  it("prevents a duplicate workflow state from becoming default and saves the other edits", async () => {
    const { data, requests } = server();
    data.states = [started, { ...review, is_duplicate_state: true }];
    const { open, user } = show();
    const dialog = await open();
    await user.click(await dialog.findByRole("button", { name: "Edit Review" }));
    expect(dialog.getByText(messages.time.process.duplicateState)).toBeVisible();
    const name = dialog.getByRole("textbox", { name: "State name" });
    const defaultSwitch = dialog.getByRole("switch", { name: "Default for this type" });
    expect(defaultSwitch).not.toBeChecked();
    expect(defaultSwitch).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Edit In progress" })).toBeDisabled();
    fireEvent.change(name, { target: { value: "  Recheck  " } });
    await user.click(
      within(dialog.getByRole("tabpanel", { name: "Workflow" })).getByRole("button", {
        name: "Save",
      }),
    );
    await waitFor(() =>
      expect(
        requests.find(({ path }) => path === "rpc/time_save_workflow_state")?.body?.p_state,
      ).toMatchObject({
        id: "review",
        revision: 2,
        name: "Recheck",
        is_type_default: false,
      }),
    );
  });

  it("drops reverted rule changes and warns only before reducing subtask depth", async () => {
    server();
    const { open, user } = show();
    const dialog = await open();
    await user.click(await dialog.findByRole("tab", { name: "Task rules" }));
    const depth = dialog.getByRole("spinbutton", { name: messages.time.process.subtaskDepth });
    const save = dialog.getByRole("button", { name: "Save" });
    fireEvent.change(depth, { target: { value: "2" } });
    expect(dialog.getByText(messages.time.process.depthWarning)).toBeVisible();
    expect(save).toBeEnabled();
    fireEvent.change(depth, { target: { value: "4" } });
    expect(dialog.queryByText(messages.time.process.depthWarning)).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    fireEvent.change(depth, { target: { value: "3" } });
    expect(save).toBeDisabled();
  });

  it("reuses the existing labels manager for the selected team", async () => {
    server();
    const { open, user } = show();
    const dialog = await open();
    await user.click(await dialog.findByRole("button", { name: "Manage labels" }));
    const labels = within(await screen.findByRole("dialog", { name: "Labels" }));
    expect(await labels.findByRole("combobox", { name: "Label scope" })).toHaveValue("team");
    expect(labels.getAllByRole("option").map((option) => option.textContent)).toEqual(["Home"]);
  });
});

it("never grants an editing role to a guest via a stale team admin link", async () => {
  server();
  const { open } = show({ ...workspace, me: { ...workspace.me, role: "guest" } });
  const dialog = await open();
  expect(await dialog.findByText(messages.time.process.readOnly)).toBeVisible();
  expect(dialog.queryByRole("button", { name: "Manage labels" })).toBeNull();
  expect(dialog.queryByRole("button", { name: "Add state" })).toBeNull();
});

it("recovers from temporary process errors and gates label management while offline or saving", async () => {
  let failed = true;
  const save = Promise.withResolvers<Response>();
  server((path) => {
    if (path === "time_teams" && failed) return Response.json({ code: "PT500" }, { status: 500 });
    if (path === "rpc/time_update_team") return save.promise;
  });
  const { open, user } = show();
  const dialog = await open();
  expect(await dialog.findByRole("alert")).toHaveTextContent(messages.time.process.loadError);
  failed = false;
  await user.click(dialog.getByRole("button", { name: "Retry" }));
  const labels = await dialog.findByRole("button", { name: "Manage labels" });
  expect(labels).toBeEnabled();
  expect(dialog.queryByText(messages.time.task.offline)).toBeNull();
  try {
    act(() => onlineManager.setOnline(false));
    expect(dialog.getByText(messages.time.task.offline)).toBeVisible();
    expect(labels).toBeDisabled();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  expect(labels).toBeEnabled();
  await user.click(dialog.getByRole("tab", { name: "Task rules" }));
  await user.click(dialog.getByRole("switch", { name: "Complete parent tasks automatically" }));
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(labels).toBeDisabled());
  await act(async () => save.resolve(new Response(null, { status: 204 })));
  await waitFor(() => expect(labels).toBeEnabled());
});

it("renders cached team settings on the server without showing an offline warning", () => {
  const cache = new QueryClient();
  const scope = {
    workspaceId: workspace.workspace.id,
    teamId: team.id,
    memberId: actor.id,
    workspaceRole: actor.role,
    teamRole: workspace.links[0].team_role,
  };
  cache.setQueryData(
    [
      "time-process",
      undefined,
      scope.workspaceId,
      scope.teamId,
      scope.memberId,
      scope.workspaceRole,
      scope.teamRole,
    ],
    { settings: startingSettings, states: [started, review] },
  );
  const connected = onlineManager.isOnline();
  onlineManager.setOnline(false);
  try {
    const markup = document.createElement("div");
    markup.innerHTML = renderToString(
      <QueryClientProvider client={cache}>
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TeamProcessPanel scope={scope} teamName={team.name} editable />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const panel = within(markup);
    expect(panel.getByRole("button", { name: "Manage labels" })).toBeEnabled();
    expect(panel.getByRole("button", { name: "Add state" })).toBeEnabled();
    expect(panel.queryByText(messages.time.task.offline)).not.toBeInTheDocument();
    expect(io.fetch).not.toHaveBeenCalled();
  } finally {
    onlineManager.setOnline(connected);
  }
});

it("keeps a label draft if connectivity drops before the form's offline state updates", async () => {
  const { requests } = server((path) =>
    path === "rpc/time_create_label" ? Response.json("label") : undefined,
  );
  const { open } = show();
  const dialog = await open();
  fireEvent.click(await dialog.findByRole("button", { name: "Manage labels" }));
  const labels = within(await screen.findByRole("dialog", { name: "Labels" }));
  fireEvent.click(labels.getByRole("button", { name: "New label" }));
  const draft = labels.getByLabelText("Label name");
  const submit = labels.getByRole("button", { name: messages.time.task.create });
  fireEvent.change(draft, { target: { value: "Planning" } });
  try {
    await act(async () => {
      onlineManager.setOnline(false);
      expect(submit).toBeEnabled();
      fireEvent.submit(submit.closest("form")!);
    });
    expect(submit).toBeDisabled();
    expect(draft).toHaveValue("Planning");
    expect(requests.filter(({ path }) => path === "rpc/time_create_label")).toEqual([]);
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  fireEvent.click(submit);
  expect(await labels.findByRole("button", { name: "New label" })).toBeEnabled();
  expect(
    requests.filter(({ path }) => path === "rpc/time_create_label").map(({ body }) => body),
  ).toEqual([expect.objectContaining({ p_team_id: team.id, p_name: "Planning" })]);
});

it("reports a rejected label change as unsuccessful", async () => {
  const update = vi.fn().mockRejectedValue(new TimeProcessError({ code: "42501" }));
  const action = { type: "archiveLabel", labelId: "label", revision: 3, archived: true } as const;
  await expect(saveTeamProcessLabel(update, action)).resolves.toBe(false);
  expect(update).toHaveBeenCalledExactlyOnceWith(action);
});

it("shows label retry only after failure and distinguishes stale writes from other errors", async () => {
  const read = Promise.withResolvers<Response>();
  let labelsAvailable = false;
  let code = "PT409";
  server((path) => {
    if (path === "time_labels" && !labelsAvailable) return read.promise;
    if (path === "rpc/time_create_label") return Response.json({ code }, { status: 409 });
  });
  const { open, user } = show();
  const dialog = await open();
  const trigger = await dialog.findByRole("button", { name: "Manage labels" });
  await user.click(trigger);
  expect(trigger).toBeDisabled();
  expect(await dialog.findByRole("status")).toHaveTextContent("Loading");
  expect(dialog.queryByRole("button", { name: "Retry" })).toBeNull();
  await act(async () => read.resolve(Response.json({ code: "PT500" }, { status: 500 })));
  expect(await dialog.findByRole("alert")).toHaveTextContent(messages.time.task.featureLoadError);
  labelsAvailable = true;
  await user.click(dialog.getByRole("button", { name: "Retry" }));
  const labels = within(await screen.findByRole("dialog", { name: "Labels" }));
  await user.click(labels.getByRole("button", { name: "New label" }));
  fireEvent.change(labels.getByLabelText("Label name"), { target: { value: "New category" } });
  await user.click(labels.getByRole("button", { name: messages.time.task.create }));
  expect(await labels.findByText(messages.time.task.featureStale)).toBeVisible();
  code = "PT422";
  await user.click(labels.getByRole("button", { name: messages.time.task.create }));
  expect(await labels.findByText(messages.time.task.featureSaveError)).toBeVisible();
});

describe("Rule form submission", () => {
  function rules() {
    const mutateAsync = vi.fn().mockResolvedValue(undefined);
    const reset = vi.fn();
    const text = messages.time.process;
    function element({
      editable = true,
      offline = false,
      isPending = false,
      code,
      section = "settings",
    }: {
      editable?: boolean;
      offline?: boolean;
      isPending?: boolean;
      code?: string;
      section?: string;
    } = {}) {
      const mutation = {
        mutateAsync,
        reset,
        isPending,
        isError: !!code,
        error: code ? new TimeProcessError({ code }) : null,
        variables: { type: section },
      } as unknown as TimeProcessMutation;
      return (
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TeamProcessSettings
            settings={startingSettings}
            editable={editable}
            offline={offline}
            mutation={mutation}
          />
        </NextIntlClientProvider>
      );
    }
    const view = render(element());
    const depth = screen.getByLabelText(text.subtaskDepth);
    const submit = () => fireEvent.submit(depth.closest("form")!);
    return {
      text,
      mutateAsync,
      reset,
      depth,
      submit,
      update: (props: Parameters<typeof element>[0]) => view.rerender(element(props)),
    };
  }
  it("only sends edited rules while online with the original permissions and revision", async () => {
    const { text, mutateAsync, submit, update } = rules();
    submit();
    const policy = screen.getByLabelText(text.closePolicy);
    expect(
      within(policy)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual([text.policies.ask, text.policies.cascade, text.policies.none]);
    fireEvent.change(policy, { target: { value: "cascade" } });
    for (const state of [
      { editable: false },
      { offline: true },
      { isPending: true },
      { code: "PT409" },
    ]) {
      update(state);
      submit();
    }
    expect(mutateAsync).not.toHaveBeenCalled();
    update({});
    await act(async () => {
      submit();
    });
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "settings",
      revision: 5,
      patch: { subtask_close_policy: "cascade" },
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows relevant warnings, preserves conflicts and clears only correctable settings errors on edit", () => {
    const { text, reset, depth, update } = rules();
    const changeDepth = (value: string) => fireEvent.change(depth, { target: { value } });
    expect(screen.queryByText(text.estimateWarning)).toBeNull();
    expect(screen.queryByText(text.depthWarning)).toBeNull();
    update({ section: "workflow", code: "PT409" });
    changeDepth("");
    expect(screen.queryByText(text.depthWarning)).toBeNull();
    changeDepth("2");
    fireEvent.change(screen.getByLabelText(text.estimateUnit), {
      target: { value: "points_linear" },
    });
    expect(screen.getByText(text.estimateWarning)).toBeVisible();
    expect(screen.getByText(text.depthWarning)).toBeVisible();
    expect(reset).not.toHaveBeenCalled();
    update({ code: "PT409" });
    expect(screen.queryByText(text.estimateWarning)).toBeNull();
    expect(screen.queryByText(text.depthWarning)).toBeNull();
    changeDepth("1");
    expect(reset).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    update({ code: "23514" });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    changeDepth("2");
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

it("only interprets rule constraints reported as check violations", () => {
  const message = "Clear existing team estimates before changing the unit";
  expect(new TimeProcessError({ code: "23514", message }).constraint).toBe("estimates");
  expect(new TimeProcessError({ code: "42501", message }).constraint).toBeUndefined();
});

describe("Workflow editor", () => {
  function workflow() {
    const mutateAsync = vi.fn().mockResolvedValue(undefined);
    const reset = vi.fn();
    const text = messages.time.process;
    function element({
      offline = false,
      isPending = false,
      stale = false,
      section = "workflow",
      failure,
    }: {
      offline?: boolean;
      isPending?: boolean;
      stale?: boolean;
      section?: string;
      failure?: string;
    } = {}) {
      const mutation = {
        mutateAsync,
        reset,
        isPending,
        isError: stale || Boolean(failure),
        error: stale || failure ? new TimeProcessError({ code: failure ?? "PT409" }) : null,
        variables: { type: section },
      } as unknown as TimeProcessMutation;
      return (
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TeamProcessWorkflow
            states={[started, { ...review, id: "qa", name: "QA", position: 1 }, review]}
            editable
            offline={offline}
            mutation={mutation}
          />
        </NextIntlClientProvider>
      );
    }
    const view = render(element());
    const button = (name: string) => screen.getByRole("button", { name });
    return {
      text,
      reset,
      mutateAsync,
      button,
      update: (props: Parameters<typeof element>[0]) => view.rerender(element(props)),
    };
  }
  it("distinguishes existing defaults and protects changes during conflicts, saving or disconnection", async () => {
    const { text, reset, mutateAsync, button, update } = workflow();
    expect(screen.getAllByText(text.defaultState)).toHaveLength(1);
    expect(screen.queryByText(text.duplicateState)).not.toBeInTheDocument();
    expect(screen.getByText(started.name).previousElementSibling).toHaveStyle({
      backgroundColor: "rgb(18, 52, 86)",
    });
    for (const state of [{ offline: true }, { isPending: true }]) {
      update(state);
      expect(button(text.addState)).toBeDisabled();
      expect(button("Edit In progress")).toBeDisabled();
    }
    update({ section: "settings", stale: true });
    fireEvent.click(button("Edit In progress"));
    expect(reset).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Edit In progress" })).toBeVisible();
    expect(screen.getByText(text.changeDefault)).toBeVisible();
    const toggle = screen.getByRole("switch", { name: text.makeDefault });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(button("Save")).toBeEnabled();
    const field = screen.getByLabelText(text.stateName);
    const submit = () => fireEvent.submit(field.closest("form")!);
    for (const state of [{ offline: true }, { stale: true }, { isPending: true }]) {
      update(state);
      expect(button(state.isPending ? messages.time.saving : "Save")).toBeDisabled();
      submit();
    }
    update({});
    fireEvent.change(field, { target: { value: "  " } });
    submit();
    expect(mutateAsync).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " Working " } });
    await act(async () => {
      submit();
    });
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "workflow",
      existing: { id: "started", revision: 2 },
      state: {
        type: "started",
        color: "#123456",
        position: 0,
        name: "Working",
        is_type_default: true,
      },
    });
  });
  it("starts the first state at zero and clears a requested default when changing categories", async () => {
    const { text, reset, mutateAsync, button, update } = workflow();
    fireEvent.click(button(text.addState));
    update({ failure: "23514" });
    expect(button("Save")).toBeEnabled();
    expect(reset).toHaveBeenCalledTimes(1);
    const position = screen.getByLabelText(text.statePosition);
    expect(position).toHaveValue(0);
    const select = screen.getByLabelText(text.stateType);
    const change = (value: string) => fireEvent.change(select, { target: { value } });
    change("started");
    const warning = text.replaceDefault.replace("{name}", started.name);
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.getByLabelText(text.statePosition)).toHaveValue(4);
    expect(screen.queryByText(text.changeDefault)).toBeNull();
    const toggle = screen.getByRole("switch", { name: text.makeDefault });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(screen.getByText(warning)).toBeVisible();
    change("completed");
    expect(screen.queryByText(warning)).toBeNull();
    change("started");
    expect(toggle).not.toBeChecked();
    fireEvent.change(screen.getByLabelText(text.stateName), { target: { value: "Check" } });
    await act(async () => {
      fireEvent.click(button("Save"));
    });
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        state: expect.objectContaining({ name: "Check", is_type_default: false, position: 4 }),
      }),
    );
  });
});
