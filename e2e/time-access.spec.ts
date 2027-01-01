import { expect, test } from "@playwright/test";

test("Time requires both an Orbit session and a workspace membership", async ({ page }) => {
  await page.goto("/time");
  await expect(page).toHaveURL(/\/login\?redirect=%2Ftime/i);
  await page.goto("/auth/dev-login?email=e2e-time-visitor%40example.com&next=/time");
  await expect(page).toHaveURL(/\/time$/);
  await expect(
    page.getByText(/Ask the owner to add you|Попросите владельца добавить вас/),
  ).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /New team|Новая команда/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^(Time|Время)$/ }).click();
  await expect(page.getByRole("menuitem", { name: /Health|Здоровье/ })).toHaveAttribute(
    "href",
    "/health",
  );
  await expect(page.getByRole("menuitem", { name: /^(Time|Время)$/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^(Health|Здоровье)$/ }).click();
  await expect(page).toHaveURL(/\/health(?:\/|$)/);
  await page.getByRole("button", { name: /^(Health|Здоровье)$/ }).click();
  await expect(page.getByRole("menuitem", { name: /^(Money|Деньги)$/ })).toHaveAttribute(
    "href",
    "/money",
  );
  await expect(page.getByRole("menuitem", { name: /^(Time|Время)$/ })).toHaveCount(0);
});
