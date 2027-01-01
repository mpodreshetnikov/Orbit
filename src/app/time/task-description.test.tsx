import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { TaskDescription } from "./task-description";

it("keeps a labeled link accessible without rendering an empty destination as a link", () => {
  render(<TaskDescription value={"[Release notes](/docs/release)\n\n[No destination]()"} />);

  expect(screen.getByRole("link", { name: "Release notes" })).toHaveAttribute(
    "href",
    "/docs/release",
  );
  expect(screen.getByText("No destination").tagName).toBe("SPAN");
  expect(screen.queryByRole("link", { name: "No destination" })).not.toBeInTheDocument();
});

it("shows task-list text without remote media or interactive checkboxes", () => {
  render(
    <TaskDescription
      value={"- [x] Review release notes\n\n![Example](https://images.example.test/photo.png)"}
    />,
  );

  expect(screen.getByRole("listitem")).toHaveTextContent("Review release notes");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
