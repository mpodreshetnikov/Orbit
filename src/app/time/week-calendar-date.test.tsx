import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { WeekCalendarDate } from "./week-calendar-date";

it.each([
  ["en", messages, "Feb 28", /February 2028/i, /February 29th, 2028/i],
  ["ru-RU", russian, "28 февр.", /февраль 2028/i, /29 февраля 2028/i],
] as const)(
  "shows the localized civil day and closes the %s picker after selection",
  (locale, translations, text, month, day) => {
    const choose = vi.fn();
    render(
      <NextIntlClientProvider locale={locale} messages={translations} timeZone="Pacific/Honolulu">
        <WeekCalendarDate date="2028-02-28" choose={choose} />
      </NextIntlClientProvider>,
    );
    const label = translations.time.planner.chooseDate;
    const trigger = screen.getByRole("button", { name: `${label} · ${text}` });
    fireEvent.click(trigger);
    const picker = screen.getByRole("dialog", { name: label });
    expect(within(picker).getByText(month)).toBeVisible();
    fireEvent.click(within(picker).getByRole("button", { name: day }));
    expect(choose).toHaveBeenCalledWith("2028-02-29");
    expect(screen.queryByRole("dialog", { name: label })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  },
);
