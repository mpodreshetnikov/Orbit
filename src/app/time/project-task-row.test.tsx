import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { ProjectTaskRow, ProjectTaskRowsProvider } from "./project-task-row";

const hooks = vi.hoisted(() => ({
  tasks: vi.fn(),
  features: vi.fn(),
  plan: vi.fn(),
  work: vi.fn(),
  timer: vi.fn(),
  complete: vi.fn(),
}));
vi.mock("@/hooks/use-time-tasks", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-tasks")>()),
  useTimeTasks: hooks.tasks,
  useTimeTaskMutation: () => ({ reset: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/use-time-task-features", () => ({
  useTimeTaskFeatures: hooks.features,
  useTimeTaskFeatureMutation: () => ({ reset: vi.fn(), mutateAsync: hooks.complete }),
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: hooks.plan }));
vi.mock("./tracking-today", () => ({ useTrackingToday: hooks.work }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: hooks.timer }));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "member", kind: "human", role: "member", status: "active" },
  settings: { time_zone: null },
  teams: [{ id: "team", key: "HOME", archived_at: null }],
  links: [{ member_id: "member", team_id: "team" }],
} as TimeWorkspace;
const parent = {
  id: "parent",
  title: "Gather props",
  number: 1,
  team_id: "team",
  state_id: "open",
  revision: 1,
} as TimeTask;
const child = {
  ...parent,
  id: "child",
  title: "Pack brushes",
  number: 2,
  parent_task_id: parent.id,
};
const labels = messages.time.task;

function show(locale: "en" | "ru" = "en") {
  const onOpen = vi.fn();
  const onEdit = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "ru" ? russian : messages}
      timeZone="UTC"
    >
      <ProjectTaskRowsProvider data={data}>
        <ProjectTaskRow data={data} task={parent} onOpen={onOpen} onEdit={onEdit} />
        <ProjectTaskRow data={data} task={child} onOpen={onOpen} onEdit={onEdit} />
      </ProjectTaskRowsProvider>
    </NextIntlClientProvider>,
  );
  return { onOpen, onEdit };
}

describe("project task rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.tasks.mockReturnValue({
      data: {
        tasks: [parent, child],
        teams: [{ id: "team", subtask_close_policy: "ask" }],
        identifiers: [],
        states: [
          { id: "open", team_id: "team", name: "To do", type: "unstarted", is_type_default: true },
          { id: "done", team_id: "team", name: "Done", type: "completed", is_type_default: true },
        ],
      },
    });
    hooks.features.mockReturnValue({ data: { relations: [] } });
    hooks.plan.mockReturnValue({ data: [] });
    hooks.work.mockReturnValue({ query: { isSuccess: true }, slices: [], now: 0 });
    hooks.timer.mockReturnValue(undefined);
    hooks.complete.mockResolvedValue("completion");
  });

  it("uses shared queries for both rows and keeps opening and editing independent", () => {
    const { onOpen, onEdit } = show();
    expect(hooks.tasks).toHaveBeenCalledOnce();
    expect(hooks.plan).toHaveBeenCalledOnce();
    expect(hooks.work).toHaveBeenCalledOnce();
    const title = screen.getByRole("button", { name: "HOME-1 Gather props" });
    expect(title).toHaveAttribute("data-project-task-title", parent.id);
    fireEvent.click(title);
    expect(onOpen).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: `${labels.edit} ${parent.title}` }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("waits for the subtask policy choice before completing a parent", async () => {
    const { onOpen } = show();
    fireEvent.click(
      screen.getByRole("button", {
        name: `${labels.completeTask.replace("{title}", parent.title)}`,
      }),
    );
    const dialog = screen.getByRole("dialog", { name: labels.completeParent });
    expect(hooks.complete).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: labels.onlyParent }));
    expect(await screen.findByText(labels.completionSaved)).toBeInTheDocument();
    expect(hooks.complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: parent.id,
      revision: 1,
      stateId: "done",
      mode: "parent",
    });
  });

  it("starts an unambiguous linked slot without opening the task", () => {
    const run = vi.fn();
    const open = vi.fn();
    const date = new Date().toISOString().slice(0, 10);
    hooks.timer.mockReturnValue({
      show: true,
      query: { data: { state: null, sessions: [] } },
      run,
      open,
    });
    hooks.plan.mockReturnValue({
      data: [
        {
          id: "slot",
          task_id: parent.id,
          plan_date: date,
          starts_at: `${date}T10:00:00Z`,
          duration_minutes: 30,
          time_zone: "UTC",
          time_mode: "timed",
          sort_order: 0,
        },
      ],
    });
    const { onOpen } = show();
    fireEvent.click(
      screen.getByRole("button", { name: `${messages.time.tracking.start} · ${parent.title}` }),
    );
    expect(run).toHaveBeenCalledExactlyOnceWith({
      type: "start",
      task_id: parent.id,
      plan_id: "slot",
    });
    expect(open).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "0s", "20 min"],
    ["ru", "0 с", "20 мин"],
  ] as const)("shows compact recorded time in %s", (locale, zero, twentyMinutes) => {
    hooks.timer.mockReturnValue({ show: true, query: {} });
    hooks.work.mockReturnValue({
      query: { isSuccess: true },
      now: 1_201_000,
      slices: [
        {
          record: { session: { task_id: child.id }, source: "manual" },
          from: 1_000,
          to: 1_201_000,
        },
      ],
    });
    show(locale);
    expect(screen.getByText(zero)).toBeInTheDocument();
    expect(screen.getByText(twentyMinutes)).toBeInTheDocument();
  });
});
