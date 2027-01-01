/** @vitest-environment jsdom */

import { render, screen } from "@testing-library/react";
import React from "react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import { Tabs } from "@/components/ui/tabs";
import messages from "@/messages/en.json";
import { TimeNavigation } from "./time-navigation";

it("lists available work sections and retains account and team navigation", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Tabs value="today">
        <TimeNavigation section="today" available={["reports", "today"]} onChange={vi.fn()} />
      </Tabs>
    </NextIntlClientProvider>,
  );

  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    messages.time.today.heading,
    messages.time.reports.heading,
    messages.time.teams,
    messages.time.members,
    messages.time.trash.heading,
    messages.time.profile,
  ]);
});
