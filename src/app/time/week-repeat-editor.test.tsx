import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimeRecurrenceSeries } from "@/hooks/use-time-recurrences";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekRepeatEditor } from "./week-repeat-editor";

const hooks = vi.hoisted(() => ({ series: vi.fn(), write: vi.fn() }));
vi.mock("@/hooks/use-time-recurrences", () => ({
  useTimeRecurrenceSeries: hooks.series,
  useTimeRecurrenceMutation: () => ({ mutateAsync: hooks.write }),
  useTimeRecurrencePreview: () => {
    const [reset, setReset] = React.useState<boolean>();
    const mutate = React.useCallback(({ reset }: { reset: boolean }) => setReset(reset), []);
    return {
      mutate,
      data:
        reset === undefined
          ? undefined
          : { revision: 6, affected_count: reset ? 5 : 3, preserved_exceptions: reset ? 0 : 2 },
      variables: { reset },
    };
  },
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: () => ({ data: { tasks: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], directions: [] } }),
}));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "member" },
  settings: { time_zone: "UTC" },
  links: [{ team_id: "team", member_id: "member" }],
  teams: [{ id: "team" }],
} as TimeWorkspace;

it("previews an occurrence split, recalculates reset impact and saves with the preview revision", async () => {
  hooks.series.mockReturnValue({
    data: [
      {
        id: "series",
        title: "Water the garden",
        team_id: "team",
        kind: "meeting",
        time_mode: "date_only",
        time_zone: "UTC",
        preset: "daily",
        frequency: "day",
        weekdays: [],
        end_kind: "never",
        revision: 5,
      } satisfies Partial<TimeRecurrenceSeries>,
    ],
  });
  hooks.write.mockResolvedValue(undefined);
  const close = vi.fn();
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <WeekRepeatEditor
        data={data}
        target={{ seriesId: "series", date: "2028-03-01" }}
        onClose={close}
      />
    </NextIntlClientProvider>,
  );
  const title = screen.getByRole("textbox", { name: "Title" });
  await user.clear(title);
  await user.type(title, "Water every morning");
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  expect(await screen.findByText("2 manually changed occurrences will stay.")).toBeVisible();
  await user.click(
    screen.getByRole("checkbox", { name: "Reset manually changed occurrences too" }),
  );
  expect(await screen.findByText("5 occurrences will change.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save this and future" }));
  expect(hooks.write).toHaveBeenLastCalledWith({
    type: "apply",
    series: { id: "series", revision: 6 },
    change: {
      type: "split",
      occurrence_date: "2028-03-01",
      reset_exceptions: true,
      fields: expect.objectContaining({ title: "Water every morning" }),
    },
  });
  expect(close).toHaveBeenCalledOnce();
});
