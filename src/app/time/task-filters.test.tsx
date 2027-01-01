import React, { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import { SelectItem } from "@/components/ui/select";
import messages from "@/messages/en.json";
import { TaskFilterSelect, TaskFilters } from "./task-filters";

function Example({ count }: { count: number }) {
  const [search, setSearch] = useState("");
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskFilters
        search={search}
        setSearch={setSearch}
        count={count}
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

it("keeps search and the mobile and desktop filters independently accessible", () => {
  const { rerender } = render(<Example count={0} />);
  const compact = screen.getByRole("button", { name: "Filters" });
  const advanced = screen.getByRole("button", { name: "More filters" });
  const compactPanel = document.getElementById(compact.getAttribute("aria-controls")!);
  const advancedPanel = document.getElementById(advanced.getAttribute("aria-controls")!);
  const search = screen.getByRole("searchbox");

  expect(compact).toHaveAttribute("aria-expanded", "false");
  expect(compact).toHaveClass("border-input");
  expect(advanced).toHaveAttribute("aria-expanded", "false");
  expect(compactPanel).toHaveClass("hidden", "sm:block");
  expect(advancedPanel).toHaveClass("sm:hidden");
  expect(screen.queryByLabelText("Priority")).not.toBeInTheDocument();
  expect(advanced.querySelector("svg")).not.toHaveClass("rotate-180");
  for (const icon of document.querySelectorAll("svg")) {
    expect(icon).toHaveAttribute("aria-hidden", "true");
  }

  fireEvent.change(search, { target: { value: "Prepare" } });
  expect(screen.getByText("Prepare", { selector: "output" })).toBeVisible();
  fireEvent.click(compact);
  expect(compact).toHaveAttribute("aria-expanded", "true");
  expect(compactPanel).not.toHaveClass("hidden");
  expect(compactPanel).toContainElement(screen.getByLabelText("Project"));
  expect(advancedPanel).toContainElement(screen.getByLabelText("Priority"));
  fireEvent.click(compact);
  expect(screen.queryByLabelText("Priority")).not.toBeInTheDocument();
  fireEvent.click(advanced);
  expect(advanced).toHaveAttribute("aria-expanded", "true");
  expect(advancedPanel).not.toHaveClass("sm:hidden");
  expect(advancedPanel).toContainElement(screen.getByLabelText("Priority"));
  expect(advanced.querySelector("svg")).toHaveClass("rotate-180");

  rerender(<Example count={2} />);
  expect(compact).toHaveAccessibleName("Filters · 2");
  expect(compact).toHaveClass("bg-secondary");
  expect(advanced).toHaveAccessibleName("More filters · 2");
  fireEvent.click(advanced);
  expect(advanced).toHaveAttribute("aria-expanded", "false");
  expect(compact).toHaveAttribute("aria-expanded", "false");
  expect(advancedPanel).toHaveClass("sm:hidden");
  expect(compactPanel).toHaveClass("hidden");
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
