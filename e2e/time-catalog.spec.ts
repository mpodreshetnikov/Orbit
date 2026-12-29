import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const ownerEmail = process.env.E2E_TIME_OWNER_EMAIL;

test.use({ viewport: { width: 390, height: 844 }, locale: "en-US" });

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
  await expect(page.getByRole("tab", { name: "Teams", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  const project = `E2E Catalog ${randomUUID()}`;
  const parent = "Training";
  const child = "Endurance";
  const title = "Finish the first session";
  const monday = "2026-01-05";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const projectButton = page.getByRole("button", { name: new RegExp(`^${project} PRJ-\\d+$`) });
  const projectHeading = page.getByRole("heading", { name: project, exact: true });
  const dialog = page.getByRole("dialog");
  const goal = page.getByRole("checkbox", { name: title, exact: true });
  const trashRow = page.getByRole("listitem").filter({ has: button(`Actions for ${project}`) });

  async function openProjects() {
    await page.getByRole("tab", { name: "Projects", exact: true }).click();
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
    await projectButton.click();
    await expect(projectHeading).toBeVisible();

    await createDirection(parent);
    await createDirection(child, parent);
    const parentRow = page.getByRole("listitem").filter({ has: button(`Actions for ${parent}`) });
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
    await projectButton.click();
    await expect(parentRow.getByText(child, { exact: true })).toBeVisible();
    await page.getByLabel("Week starts on", { exact: true }).fill(monday);
    await expect(goal).toBeChecked();

    await projectAction("Move to trash");
    await expect(projectHeading).toHaveCount(0);
    await expect(projectButton).toHaveCount(0);
    await openTrash();
    await expect(trashRow).toContainText("3 nested items");
    await trashRow.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(trashRow).toHaveCount(0);
    await button("Back to projects").click();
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
