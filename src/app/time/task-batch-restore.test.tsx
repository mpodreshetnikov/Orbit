import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { io, resetTimeServer, setup } from "../../../test/utils/web/time-hooks";
import messages from "@/messages/en.json";
import { TaskBatchRestore } from "./task-batch-restore";

vi.mock("@/lib/supabase", async () => {
  const { createTimeClientModule } = await import("../../../test/utils/web/time-hooks");
  return createTimeClientModule();
});

const t = createTranslator({ locale: "en", messages, namespace: "time.batch" });
const { apply, cancel } = messages.common;
const task = { task_id: "notes", revision: 3, title: "Write notes", identifier: "HOME-23" };
const restore = (count: number) => t("restoreSelected", { count });
const button = (name: string) => screen.getByRole("button", { name });
const dialog = () => within(screen.getByRole("dialog", { name: t("actions.restore") }));
const oneRestored = { group_id: "group", results: [{ index: 0, status: "applied" }] };

type Handler = (path: string) => Response | Promise<Response>;
function backend(handler: Handler) {
  const requests: { endpoint: string; body: unknown }[] = [];
  io.fetch.mockImplementation(async (input, init) => {
    const endpoint = new URL(String(input)).pathname.split("/").at(-1)!;
    requests.push({ endpoint, body: JSON.parse(String(init?.body)) });
    return handler(endpoint);
  });
  return requests;
}

function show(props: Partial<React.ComponentProps<typeof TaskBatchRestore>> = {}) {
  const { wrapper: Provider } = setup();
  const frame = (options = props) => (
    <Provider>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TaskBatchRestore workspaceId="home" items={[task]} {...options} />
      </NextIntlClientProvider>
    </Provider>
  );
  const view = render(frame());
  return (options: typeof props) => view.rerender(frame(options));
}

beforeEach(() => resetTimeServer());

it("offers restoration up to the batch limit and reports larger selections", () => {
  const items = Array.from({ length: 101 }, (_, index) => ({ ...task, task_id: `task-${index}` }));
  const update = show({ items: [] });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  update({ items: items.slice(0, 100) });
  expect(button(restore(100))).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  update({ items });
  expect(button(restore(101))).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(t("selectionLimit", { limit: 100 }));
  fireEvent.click(button(restore(101)));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(io.fetch).not.toHaveBeenCalled();
});

it("blocks an offline or pending restore and clears the selection after success", async () => {
  const pending = Promise.withResolvers<Response>();
  const calls = backend(() => pending.promise);
  const onRestored = vi.fn();
  const update = show({ disabled: true, onRestored });
  const trigger = button(restore(1));
  expect(trigger).toBeDisabled();
  fireEvent.click(trigger);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  update({ onRestored });
  fireEvent.click(trigger);
  expect(dialog().getByRole("note")).toHaveTextContent(t("caution.restore"));
  expect(dialog().queryByRole("combobox")).not.toBeInTheDocument();
  fireEvent.click(dialog().getByRole("button", { name: cancel }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(calls).toEqual([]);

  fireEvent.click(trigger);
  const confirm = dialog().getByRole("button", { name: apply });
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm).toBeDisabled());
  expect(trigger).toBeDisabled();
  expect(dialog().getByRole("button", { name: cancel })).toBeDisabled();
  expect(onRestored).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeVisible();
  await waitFor(() =>
    expect(calls).toEqual([
      {
        endpoint: "time_batch_tasks",
        body: {
          p_workspace_id: "home",
          p_items: [{ task_id: "notes", revision: 3 }],
          p_action: { type: "restore" },
        },
      },
    ]),
  );

  pending.resolve(Response.json(oneRestored));
  expect(await screen.findByRole("status")).toHaveTextContent(
    t("report", { applied: 1, skipped: 0, failed: 0 }),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onRestored).toHaveBeenCalledOnce();
});

it("keeps a failed restore open and supports undo without a completion callback", async () => {
  const pendingUndo = Promise.withResolvers<Response>();
  let canRestore = false;
  const calls = backend((endpoint) => {
    if (endpoint === "time_undo_task_batch") return pendingUndo.promise;
    return canRestore
      ? Response.json(oneRestored)
      : Response.json({ code: "PT409" }, { status: 409 });
  });
  const update = show();
  fireEvent.click(button(restore(1)));
  fireEvent.click(dialog().getByRole("button", { name: apply }));
  expect(await dialog().findByRole("alert")).toHaveTextContent(t("errors.stale"));
  expect(screen.getByRole("dialog")).toBeVisible();

  canRestore = true;
  fireEvent.click(dialog().getByRole("button", { name: apply }));
  const undo = await screen.findByRole("button", { name: t("undo") });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(undo).toBeEnabled();
  update({ disabled: true });
  expect(undo).toBeDisabled();
  fireEvent.click(undo);
  expect(calls.map(({ endpoint }) => endpoint)).toEqual(["time_batch_tasks", "time_batch_tasks"]);
  update({ disabled: false });
  fireEvent.click(undo);
  await waitFor(() => expect(undo).toBeDisabled());
  expect(button(restore(1))).toBeDisabled();
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      endpoint: "time_undo_task_batch",
      body: { p_workspace_id: "home", p_group_id: "group" },
    }),
  );
  pendingUndo.resolve(Response.json(null));
  expect(await screen.findByText(t("undone"))).toHaveAttribute("role", "status");
  expect(screen.queryByRole("button", { name: t("undo") })).not.toBeInTheDocument();
});
