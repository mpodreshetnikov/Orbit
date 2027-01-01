import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const ownerEmail = process.env.E2E_TIME_OWNER_EMAIL;

test.use({ viewport: { width: 390, height: 844 }, locale: "en-US" });

async function openSection(page: Page, name: string) {
  const menu = page.getByRole("button", { name: /^Time sections, current section / });
  await menu.click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  await expect(menu).toHaveAccessibleName(`Time sections, current section ${name}`);
}

test("Time keeps a project, its nested directions, and its weekly goal through reload and trash", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(210_000);
  test.skip(
    !ownerEmail || !baseURL,
    "Requires a local Orbit instance and E2E_TIME_OWNER_EMAIL for an existing Family owner",
  );
  if (!ownerEmail || !baseURL) return;
  const origin = new URL(baseURL);
  test.skip(
    !["localhost", "127.0.0.1"].includes(origin.hostname),
    "Requires a local Orbit instance",
  );

  await context.addCookies([{ name: "app.lang", value: "en", url: origin.origin }]);
  await context.addInitScript(() => {
    localStorage.setItem("app.settings", JSON.stringify({ state: { language: "en" }, version: 0 }));
  });
  const login = new URL("/auth/dev-login", origin);
  login.search = new URLSearchParams({ email: ownerEmail, next: "/time" }).toString();
  await page.goto(login.href);
  await expect(page).toHaveURL(new URL("/time", origin).href);
  await expect(
    page.getByRole("button", { name: "Time sections, current section Today" }),
  ).toBeVisible();

  const project = `E2E Catalog ${randomUUID()}`;
  const parent = "Training";
  const child = "Endurance";
  const title = "Finish the first session";
  const monday = "2026-01-05";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const projectButton = page.getByRole("button", { name: new RegExp(`^${project} PRJ-\\d+\\b`) });
  const projectHeading = page.getByRole("heading", { name: project, exact: true });
  const catalogSearch = page.getByLabel("Find a project", { exact: true });
  const directionSearch = page.getByLabel("Find a task or direction", { exact: true });
  const dialog = page.getByRole("dialog");
  const goal = page.getByRole("checkbox", { name: title, exact: true });
  const trashRow = page.getByRole("listitem").filter({ has: button(`Actions for ${project}`) });

  async function openProjects() {
    await openSection(page, "Projects");
    await expect(button("Trash")).toBeVisible();
  }

  async function submit(name: string) {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  async function projectAction(action: string) {
    await button(`Actions for ${project}`).click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
    await expect(dialog.getByRole("heading", { name: action, exact: true })).toBeVisible();
    await expect(dialog.getByText(project, { exact: false })).toBeVisible();
    await submit(action);
  }

  async function createDirection(name: string, parentName?: string) {
    await button("New direction").click();
    await dialog.getByLabel("Direction name", { exact: true }).fill(name);
    if (parentName) {
      await dialog
        .getByRole("combobox", { name: /^Parent direction/ })
        .selectOption({ label: parentName });
    }
    await submit("Create");
  }

  async function openTrash() {
    await button("Trash").click();
    await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeVisible();
  }

  let created = false;
  try {
    await openProjects();
    await button("New project").click();
    await dialog.getByLabel("Project name", { exact: true }).fill(project);
    await submit("Create");
    created = true;
    await expect(projectHeading).toBeVisible();

    await createDirection(parent);
    await createDirection(child, parent);
    const parentRow = page.getByRole("listitem").filter({ has: button(`Actions for ${parent}`) });
    await expect(parentRow.getByText(child, { exact: true })).toHaveCount(0);
    await button("Expand all").click();
    await expect(parentRow.getByText(child, { exact: true })).toBeVisible();

    await button("New weekly goal").click();
    await dialog.getByLabel("Goal title", { exact: true }).fill(title);
    await dialog.getByLabel("Week starts on", { exact: true }).fill(monday);
    await submit("Create");
    await expect(goal).not.toBeChecked();
    await goal.click();
    await expect(goal).toBeChecked();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        }),
      )
      .toBe(0);

    await page.reload();
    await openProjects();
    const query = `  ${project.toUpperCase()}  `;
    await catalogSearch.fill(query);
    await expect(projectButton).toContainText("2 open directions");
    await projectButton.click();
    await expect(parentRow.getByText(child, { exact: true })).toBeVisible();
    await page.getByLabel("Week starts on", { exact: true }).fill(monday);
    await expect(goal).toBeChecked();

    await directionSearch.fill(child.toUpperCase());
    await expect(button("Collapse all")).toBeDisabled();
    await button(`Actions for ${project}`).click();
    await page.getByRole("menuitem", { name: "Project tasks", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Time sections, current section Tasks" }),
    ).toBeVisible();
    await button("Back to projects").click();
    await expect(directionSearch).toHaveValue(child.toUpperCase());
    await expect(goal).toBeChecked();
    await button("Back to projects").click();
    await expect(catalogSearch).toHaveValue(query);
    await expect(projectButton).toBeFocused();
    await projectButton.click();

    await projectAction("Move to trash");
    await expect(projectHeading).toHaveCount(0);
    await expect(projectButton).toHaveCount(0);
    await openTrash();
    await expect(trashRow).toContainText("3 nested items");
    await trashRow.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(trashRow).toHaveCount(0);
    await button("Back to projects").click();
    await expect(catalogSearch).toHaveValue(query);
    await expect(button("Trash")).toBeFocused();
    await projectButton.click();
    await expect(parentRow.getByText(child, { exact: true })).toBeVisible();
    await expect(goal).toBeChecked();
  } finally {
    await test.step("Permanently remove this test's project", async () => {
      await page.reload();
      await openProjects();
      if (await projectButton.isVisible()) await projectAction("Move to trash");
      await openTrash();
      if (created) await expect(trashRow).toBeVisible();
      if (await trashRow.isVisible()) {
        await projectAction("Delete permanently");
        await expect(trashRow).toHaveCount(0);
        await button("Back to projects").click();
        await expect(projectButton).toHaveCount(0);
      }
    });
  }
});

test("Time tasks support editing, subtasks, status, filters, reload, and a 390px viewport", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(360_000);
  test.skip(
    !ownerEmail ||
      !baseURL ||
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    "Requires a local Orbit instance, Supabase browser config, and E2E_TIME_OWNER_EMAIL",
  );
  if (
    !ownerEmail ||
    !baseURL ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )
    return;
  const origin = new URL(baseURL);
  const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(supabase.hostname);
  test.skip(!loopback, "Task cleanup requires the local Supabase endpoint");
  if (!loopback) return;
  test.skip(
    !["localhost", "127.0.0.1"].includes(origin.hostname),
    "Requires a local Orbit instance",
  );
  await context.addCookies([{ name: "app.lang", value: "en", url: origin.origin }]);
  await context.addInitScript(() => {
    localStorage.setItem("app.settings", JSON.stringify({ state: { language: "en" }, version: 0 }));
  });
  const login = new URL("/auth/dev-login", origin);
  login.search = new URLSearchParams({ email: ownerEmail, next: "/time" }).toString();
  await page.goto(login.href);
  await expect(page).toHaveURL(new URL("/time", origin).href);
  await openSection(page, "Tasks");

  const nonce = randomUUID().slice(0, 8);
  const originalTitle = `E2E task ${nonce}`;
  const editedTitle = `E2E task edited ${nonce}`;
  const childTitle = `E2E subtask ${nonce}`;
  const dialog = page.getByRole("dialog");
  const search = page.getByRole("searchbox", { name: "Search tasks and projects" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function selectMobileView(label: string) {
    const controls = page.getByRole("group", { name: "View" });
    const quick = controls.getByRole("button", { name: label, exact: true });
    if (await quick.count()) {
      await quick.click();
      if (label !== "Deleted") await expect(quick).toHaveAttribute("aria-pressed", "true");
      return;
    }
    const more = controls.getByRole("combobox", { name: "More", exact: true });
    await more.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(more).toHaveText(label);
  }
  const taskIds: string[] = [];
  let taskWorkspaceId = "";
  let accessToken = "";
  page.on("request", async (request) => {
    if (!request.url().includes("/rest/v1/rpc/time_create_task")) return;
    const body = request.postDataJSON() as { p_workspace_id?: string };
    taskWorkspaceId = body.p_workspace_id ?? taskWorkspaceId;
    accessToken = (await request.allHeaders()).authorization ?? accessToken;
  });
  page.on("response", async (response) => {
    if (!response.url().includes("/rest/v1/rpc/time_create_task")) return;
    const value: unknown = await response.json();
    if (typeof value === "string") taskIds.push(value);
  });
  const submit = async (label: string) => {
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await expect(dialog).toBeHidden();
  };

  let testFailure: unknown;
  try {
    await page.getByRole("button", { name: "New task", exact: true }).click();
    await dialog.getByLabel("Task title", { exact: true }).fill(originalTitle);
    await submit("Create");
    await expect.poll(() => taskIds.length).toBe(1);
    expect(taskWorkspaceId).toBeTruthy();
    expect(accessToken).toMatch(/^Bearer\s+\S+/);
    await page.getByRole("button", { name: "Open task", exact: true }).click();
    await dialog.getByRole("button", { name: "Edit", exact: true }).click();
    await dialog.getByLabel("Task title", { exact: true }).fill(editedTitle);
    await dialog
      .getByLabel("Description", { exact: true })
      .fill("Created by the responsive task flow.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    // A refreshed title can appear while the edit form still shows the prior revision.
    await expect(dialog.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(dialog.getByLabel("Description", { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
    const note = dialog.getByText("Created by the responsive task flow.", { exact: true });
    await expect(note).toBeVisible();
    await expect
      .poll(() => note.evaluate((p) => p.parentElement?.clientHeight ?? 0))
      .toBeGreaterThan(0);

    await dialog.getByRole("button", { name: "New subtask", exact: true }).click();
    await dialog.getByLabel("Task title", { exact: true }).fill(childTitle);
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
    await expect.poll(() => taskIds.length).toBe(2);
    await dialog
      .getByRole("combobox", { name: "Status", exact: true })
      .selectOption({ label: "Done" });
    const choiceDialog = page.getByRole("dialog").filter({ hasText: "Complete parent task" });
    await expect(choiceDialog).toBeVisible();
    await expect(choiceDialog).toContainText("1 open subtask");
    const completionResponse = page.waitForResponse((response) => {
      if (!response.url().includes("/rest/v1/rpc/time_complete_task")) return false;
      const request = response.request().postDataJSON() as {
        p_task_id?: string;
        p_mode?: string;
      };
      return request.p_task_id === taskIds[0] && request.p_mode === "parent";
    });
    await choiceDialog.getByRole("button", { name: "Only the parent", exact: true }).click();
    const completed = await completionResponse;
    expect(completed.ok()).toBeTruthy();
    const status = dialog.getByRole("combobox", { name: "Status", exact: true });
    await expect(status).toBeEnabled({ timeout: 60_000 });
    await expect(status.locator("option:checked")).toHaveText("Done");
    await expect(dialog.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: new RegExp(childTitle) }).click();
    const childStatus = dialog.getByRole("combobox", { name: "Status", exact: true });
    await expect(childStatus.locator("option:checked")).toHaveText("Todo");
    await dialog.getByRole("button", { name: new RegExp(editedTitle) }).click();
    await expect(status.locator("option:checked")).toHaveText("Done");
    const undoResponse = page.waitForResponse((response) => {
      if (!response.url().includes("/rest/v1/rpc/time_undo_task_completion")) return false;
      const request = response.request().postDataJSON() as { p_completion_id?: string };
      return typeof request.p_completion_id === "string";
    });
    await dialog.getByRole("button", { name: "Undo", exact: true }).click();
    const undone = await undoResponse;
    expect(undone.ok()).toBeTruthy();
    await expect(status.locator("option:checked")).toHaveText("Todo");
    await dialog.getByRole("button", { name: new RegExp(childTitle) }).click();
    await expect(
      dialog.getByRole("combobox", { name: "Status", exact: true }).locator("option:checked"),
    ).toHaveText("Todo");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await selectMobileView("All tasks");
    await search.fill(childTitle);
    await expect(page.getByText(childTitle, { exact: true })).toBeVisible();

    await page.reload();
    await openSection(page, "Tasks");
    await selectMobileView("All tasks");
    await search.fill(editedTitle);
    await expect(page.getByText(editedTitle, { exact: true })).toBeVisible();
    await page.getByText(editedTitle, { exact: true }).click();
    await expect(dialog.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
    await expect(note).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await search.fill(childTitle);
    await expect(page.getByText(childTitle, { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBe(0);

    await search.fill("");
    await selectMobileView("All tasks");
    await button("Select tasks").click();
    await page.getByRole("checkbox", { name: `Select ${editedTitle}`, exact: true }).check();
    await page.getByRole("checkbox", { name: `Select ${childTitle}`, exact: true }).check();
    await expect(page.getByRole("status").filter({ hasText: "2 tasks selected" })).toBeVisible();
    await button("Bulk edit").click();
    await dialog.getByRole("combobox", { name: "Action", exact: true }).selectOption({
      label: "Change priority",
    });
    await dialog.getByRole("combobox", { name: "Priority", exact: true }).selectOption({
      label: "Urgent",
    });
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(dialog).toBeHidden();
    const parentTaskRow = page.locator(`[data-task-sort-row]`).filter({ hasText: editedTitle });
    const childTaskRow = page.locator(`[data-task-sort-row]`).filter({ hasText: childTitle });
    await expect(parentTaskRow).toContainText("Urgent");
    await expect(childTaskRow).toContainText("Urgent");
    await button("Undo").click();
    await expect(
      page.getByRole("status").filter({ hasText: "Batch changes undone." }),
    ).toBeVisible();
    await expect(parentTaskRow).not.toContainText("Urgent");
    await expect(childTaskRow).not.toContainText("Urgent");

    await button(`Actions for ${editedTitle}`).click();
    await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Move to Trash", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Move to Trash", exact: true }).click();
    await expect(dialog).toBeHidden();
    await selectMobileView("Deleted");
    await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeVisible();
    const deletedParent = page.getByRole("listitem").filter({ hasText: editedTitle });
    await expect(deletedParent).toContainText("1 nested item");
    await deletedParent
      .locator(":scope > div")
      .getByRole("button", { name: "Restore", exact: true })
      .click();
    await expect(deletedParent).toHaveCount(0);
    await page.getByRole("button", { name: "Back to tasks", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
    await selectMobileView("All tasks");
    await search.fill(editedTitle);
    await expect(page.getByText(editedTitle, { exact: true })).toBeVisible();
    await search.fill(childTitle);
    await expect(page.getByText(childTitle, { exact: true })).toBeVisible();
  } catch (error) {
    testFailure = error;
    throw error;
  } finally {
    try {
      if (taskIds[0] && taskWorkspaceId && accessToken) {
        const base = supabase.origin;
        const headers = {
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          Authorization: accessToken,
        };
        const parentQuery = `${base}/rest/v1/time_tasks?select=id,revision,deleted_at&workspace_id=eq.${taskWorkspaceId}&id=eq.${taskIds[0]}`;
        const currentResponse = await context.request.get(parentQuery, { headers });
        expect(currentResponse.ok()).toBeTruthy();
        const currentRows = (await currentResponse.json()) as {
          id: string;
          revision: number;
          deleted_at: string | null;
        }[];
        if (currentRows.length) {
          if (!currentRows[0].deleted_at) {
            const trashed = await context.request.post(`${base}/rest/v1/rpc/time_trash_task`, {
              headers,
              data: {
                p_workspace_id: taskWorkspaceId,
                p_task_id: taskIds[0],
                p_expected_revision: currentRows[0].revision,
                p_keep_children: false,
              },
            });
            expect(trashed.ok()).toBeTruthy();
          }
          const trashedResponse = await context.request.get(parentQuery, { headers });
          expect(trashedResponse.ok()).toBeTruthy();
          const trashedRows = (await trashedResponse.json()) as { id: string; revision: number }[];
          const purgeRevision = trashedRows[0]?.revision ?? currentRows[0].revision + 1;
          const purged = await context.request.post(`${base}/rest/v1/rpc/time_purge_task`, {
            headers,
            data: {
              p_workspace_id: taskWorkspaceId,
              p_task_id: taskIds[0],
              p_expected_revision: purgeRevision,
            },
          });
          expect(purged.ok()).toBeTruthy();
          const ownedIds = taskIds.slice(0, 2);
          const remainingResponse = await context.request.get(
            `${base}/rest/v1/time_tasks?select=id&workspace_id=eq.${taskWorkspaceId}&id=in.(${ownedIds.join(",")})`,
            { headers },
          );
          expect(remainingResponse.ok()).toBeTruthy();
          expect(await remainingResponse.json()).toEqual([]);
        }
      }
    } catch (cleanupError) {
      if (!testFailure) throw cleanupError;
    }
  }
});
