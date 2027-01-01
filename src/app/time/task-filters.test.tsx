import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";
import messages from "@/messages/en.json";
import { TaskFilters } from "./task-filters";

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
  fireEvent.click(compact);
  expect(advanced).toHaveAttribute("aria-expanded", "false");
  expect(compact).toHaveAttribute("aria-expanded", "false");
  expect(advancedPanel).toHaveClass("sm:hidden");
  expect(compactPanel).toHaveClass("hidden");
});
