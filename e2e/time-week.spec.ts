import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, locale: "en-US" });

async function openPlanner(page: Page) {
  await page.getByRole("button", { name: /^Time sections, current section / }).click();
  await page.getByRole("menuitemradio", { name: "Planner", exact: true }).click();
  await expect(page.getByRole("button", { name: "By days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

test("A meeting is visible after reload, can be marked held and moved to planner trash on a phone", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const email = process.env.E2E_TIME_OWNER_EMAIL;
  test.skip(!email || !baseURL, "Requires a local Family owner");
  if (!email || !baseURL) return;
  const origin = new URL(baseURL);
  test.skip(!["localhost", "127.0.0.1"].includes(origin.hostname), "Local Orbit only");
  await context.addCookies([{ name: "app.lang", value: "en", url: origin.origin }]);
  await context.addInitScript(() => {
    localStorage.setItem("app.settings", JSON.stringify({ state: { language: "en" }, version: 0 }));
  });
  const login = new URL("/auth/dev-login", origin);
  login.search = new URLSearchParams({ email, next: "/time" }).toString();
  await page.goto(login.href);
  await expect(page).toHaveURL(new URL("/time", origin).href);
  await openPlanner(page);

  const name = `Training review ${randomUUID()}`;
  const meeting = page.getByRole("button", { name, exact: true });
  const actions = page.getByRole("button", { name: `Actions for ${name}`, exact: true });
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Add slot", exact: true }).first().click();
  await dialog
    .getByRole("combobox", { name: "Add", exact: true })
    .selectOption({ label: "Meeting" });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Title", { exact: true }).fill(name);
  await dialog
    .getByRole("combobox", { name: "Time", exact: true })
    .selectOption({ label: "At a time" });
  await dialog.getByLabel("Start time", { exact: true }).fill("15:15");
  await dialog.getByLabel("Duration in minutes").fill("45");
  const confirm = dialog.getByRole("button", { name: "Save anyway" });
  await save.click();
  await expect(confirm.or(meeting)).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(meeting).toBeVisible();
  try {
    await page.reload();
    await openPlanner(page);
    await expect(meeting).toBeVisible();
    await expect(page.getByRole("listitem").filter({ has: meeting })).toContainText("15:15–16:00");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await actions.click();
    await page.getByRole("menuitem", { name: "Took place", exact: true }).click();
    await expect(
      page
        .getByRole("listitem")
        .filter({ has: meeting })
        .getByRole("img", { name: "Done", exact: true }),
    ).toBeVisible();
  } finally {
    await page.keyboard.press("Escape");
    if (await actions.isVisible()) {
      await actions.click();
      await page.getByRole("menuitem", { name: "Move slot to trash", exact: true }).click();
      await expect(meeting).toHaveCount(0);
    }
  }
});
