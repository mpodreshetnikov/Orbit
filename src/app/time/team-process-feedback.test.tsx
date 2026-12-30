import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import { TimeProcessError, type TimeProcessMutation } from "@/hooks/use-time-process";
import messages from "@/messages/en.json";
import { ProcessSaveFeedback } from "./team-process-feedback";

function Feedback({
  mutation,
  reload = () => {},
}: {
  mutation: Partial<TimeProcessMutation>;
  reload?: () => void;
}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ProcessSaveFeedback
        mutation={mutation as TimeProcessMutation}
        section="settings"
        reload={reload}
      />
    </NextIntlClientProvider>
  );
}

const settings = { type: "settings" } as const;

it("shows only the current section's completed save", () => {
  const { rerender } = render(<Feedback mutation={{ isSuccess: true }} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  rerender(
    <Feedback
      mutation={{
        variables: { type: "workflow" } as TimeProcessMutation["variables"],
        isSuccess: true,
      }}
    />,
  );
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  rerender(
    <Feedback
      mutation={{ variables: settings as TimeProcessMutation["variables"], isPending: true }}
    />,
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  rerender(
    <Feedback
      mutation={{ variables: settings as TimeProcessMutation["variables"], isSuccess: true }}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(messages.time.saved);
});

it.each([
  [Object.assign(new Error("private exception"), { code: "PT409" }), messages.time.saveError],
  [
    new TimeProcessError({
      code: "23514",
      message: "Clear existing team estimates before changing the unit",
    }),
    messages.time.process.estimateWarning,
  ],
  [
    new TimeProcessError({
      code: "23514",
      message: "Reduce existing subtask nesting before lowering the team limit",
    }),
    messages.time.process.depthWarning,
  ],
])("provides the right guidance for a failed save", (error, message) => {
  render(
    <Feedback
      mutation={{ variables: settings as TimeProcessMutation["variables"], isError: true, error }}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.queryByRole("button", { name: "Load latest" })).not.toBeInTheDocument();
});

it("lets the member load the latest settings after a revision conflict", () => {
  const reload = vi.fn();
  render(
    <Feedback
      mutation={{
        variables: settings as TimeProcessMutation["variables"],
        isError: true,
        error: new TimeProcessError({ code: "PT409" }),
      }}
      reload={reload}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.process.stale);
  fireEvent.click(screen.getByRole("button", { name: "Load latest" }));
  expect(reload).toHaveBeenCalledOnce();
});
