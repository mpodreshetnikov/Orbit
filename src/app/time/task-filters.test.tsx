import React, { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import { SelectItem } from "@/components/ui/select";
import messages from "@/messages/en.json";
import { TaskFilterSelect, TaskFilters, TaskListToday, TaskQuickViews } from "./task-filters";

const trackingToday = vi.hoisted(() => vi.fn());
vi.mock("./tracking-today", () => ({ useTrackingToday: trackingToday }));

function Example({ count, onReset }: { count: number; onReset: () => void }) {
  const [search, setSearch] = useState("");
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskFilters
        search={search}
        setSearch={setSearch}
        count={count}
        onReset={onReset}
        primary={
          <label>
            Project
            <input />
          </label>
        }
        advanced={
          <label>
            Priority
            <input />
          </label>
        }
      />
      <output>{search}</output>
    </NextIntlClientProvider>
  );
}

it("keeps search, quick controls and the filter panel independently accessible", () => {
  const onReset = vi.fn();
  const { rerender } = render(<Example count={0} onReset={onReset} />);
  const filters = screen.getByRole("button", { name: "Filters" });
  const panel = document.getElementById(filters.getAttribute("aria-controls")!);
  const search = screen.getByRole("searchbox", { name: "Search tasks and projects" });

  expect(filters).toHaveAttribute("aria-expanded", "false");
  expect(panel).not.toBeVisible();
  expect(screen.getByLabelText("Project")).toBeVisible();
  expect(screen.queryByLabelText("Priority")).not.toBeInTheDocument();

  fireEvent.change(search, { target: { value: "Prepare" } });
  expect(screen.getByText("Prepare", { selector: "output" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(search).toHaveValue("");
  fireEvent.click(filters);
  expect(filters).toHaveAttribute("aria-expanded", "true");
  expect(panel).toContainElement(screen.getByLabelText("Priority"));
  const reset = screen.getByRole("button", { name: "Reset" });
  expect(reset).toBeDisabled();

  rerender(<Example count={2} onReset={onReset} />);
  expect(filters).toHaveAccessibleName("Filters · 2");
  expect(reset).toBeEnabled();
  fireEvent.click(reset);
  expect(onReset).toHaveBeenCalledOnce();
  fireEvent.click(filters);
  expect(panel).not.toBeVisible();
});
it("selects and resets a task filter by keyboard without leaking the reset value", () => {
  const change = vi.fn();
  const field = (value: string) => (
    <TaskFilterSelect label="Project" emptyLabel="Any" value={value} onValueChange={change}>
      <SelectItem value="garden">Garden</SelectItem>
    </TaskFilterSelect>
  );
  const { rerender } = render(field(""));
  const trigger = screen.getByRole("combobox", { name: "Project" });
  expect(trigger).toHaveTextContent("Any");
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(screen.getByRole("option", { name: "Any" })).toHaveAttribute("data-state", "checked");
  fireEvent.keyDown(screen.getByRole("option", { name: "Garden" }), { key: "Enter" });
  expect(change).toHaveBeenLastCalledWith("garden");
  rerender(field("garden"));
  expect(trigger).toHaveTextContent("Garden");
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("option", { name: "Any" }), { key: "Enter" });
  expect(change).toHaveBeenLastCalledWith("");
});

it("shows only the supplied options when the task filter has no reset label", () => {
  render(
    <TaskFilterSelect label="Group by" value="project" onValueChange={vi.fn()}>
      <SelectItem value="project">Project</SelectItem>
      <SelectItem value="team">Team</SelectItem>
    </TaskFilterSelect>,
  );

  fireEvent.keyDown(screen.getByRole("combobox", { name: "Group by" }), { key: "Enter" });
  const options = within(screen.getByRole("listbox")).getAllByRole("option");
  expect(options).toHaveLength(2);
  expect(options[0]).toHaveAccessibleName("Project");
  expect(options[1]).toHaveAccessibleName("Team");
});

it("keeps the active view when More is selected and switches on a real view option", () => {
  const setView = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskQuickViews view="backlog" setView={setView} showBlocked={false} />
    </NextIntlClientProvider>,
  );

  const trigger = screen.getByRole("combobox", { name: "More" });
  expect(trigger).toHaveTextContent("Backlog");
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("option", { name: "More" }), { key: "Enter" });
  expect(setView).not.toHaveBeenCalled();
  expect(trigger).toHaveTextContent("Backlog");

  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("option", { name: "Overdue" }), { key: "Enter" });
  expect(setView).toHaveBeenCalledExactlyOnceWith("overdue");
});

it("displays today's recorded work and handles pending or unavailable records", () => {
  const date = "2027-01-15";
  const from = Date.parse(`${date}T10:00:00Z`);
  const now = Date.parse(`${date}T10:25:00Z`);
  const slices = [{ record: { source: "manual" }, from, to: now }];
  const tree = () => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskListToday workspaceId="workspace" memberId="member" date={date} />
    </NextIntlClientProvider>
  );

  trackingToday.mockReturnValue({ query: { isPending: true }, slices: [], now });
  const { rerender } = render(tree());
  expect(screen.getByText(/^Today\s*Loading/)).toBeVisible();
  expect(trackingToday).toHaveBeenLastCalledWith("workspace", "member", date);

  trackingToday.mockReturnValue({ query: { isError: true }, slices, now });
  rerender(tree());
  expect(screen.getByText(messages.time.tracking.recordUnavailable)).toBeVisible();

  trackingToday.mockReturnValue({ query: {}, slices, now });
  rerender(tree());
  expect(screen.getByText("25 min")).toBeVisible();
  expect(screen.queryByText(messages.time.tracking.recordUnavailable)).not.toBeInTheDocument();
});
