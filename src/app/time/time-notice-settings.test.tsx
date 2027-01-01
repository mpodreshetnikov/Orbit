import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NoticeAction, NoticeSettings } from "@/hooks/use-time-notices";
import messages from "@/messages/en.json";
import { TimeNoticeSettings } from "./time-notice-settings";

const hooks = vi.hoisted(() => ({
  mutate: vi.fn(),
  mutation: vi.fn(),
  devices: vi.fn(),
  register: vi.fn(),
}));
vi.mock("@/hooks/use-time-notices", () => ({
  useTimeNoticeMutation: hooks.mutation,
  useTimePushDevices: hooks.devices,
}));
vi.mock("@/hooks/use-ensure-push-subscription", () => ({
  registerPushSubscription: hooks.register,
}));

const scope = { workspaceId: "family", memberId: "ana" };
const initial: NoticeSettings = {
  push_enabled: false,
  badge: "important",
  show_content_on_lock_screen: false,
  categories: {
    planning: { web_push: false },
    tracking: { web_push: true },
    system: { web_push: false },
  },
  reminders_enabled: false,
  reminder_offsets_minutes: [5, 0],
  morning_digest_enabled: false,
  morning_digest_time: "08:00",
};
const browser = new EventTarget();
let originalServiceWorker: PropertyDescriptor | undefined;

function show(prefs = initial) {
  function view() {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TimeNoticeSettings scope={scope} initial={prefs} />
      </NextIntlClientProvider>
    );
  }
  const { rerender, unmount } = render(view());
  return { user: userEvent.setup(), refresh: () => rerender(view()), unmount };
}
const checkbox = (name: string) =>
  screen.getByLabelText(name, { selector: "input[type=checkbox]" });
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: browser });
  hooks.devices.mockReset().mockReturnValue({ data: [] });
  hooks.mutation.mockReset().mockReturnValue({ mutate: hooks.mutate });
  hooks.mutate
    .mockReset()
    .mockImplementation((action: NoticeAction, callbacks: { onSuccess: (id?: string) => void }) =>
      callbacks.onSuccess(action.type === "test" ? "test-id" : undefined),
    );
  hooks.register.mockReset().mockResolvedValue("registered");
});

afterEach(() => {
  if (originalServiceWorker)
    Object.defineProperty(navigator, "serviceWorker", originalServiceWorker);
  else Reflect.deleteProperty(navigator, "serviceWorker");
});

it("saves unique descending reminder offsets, digest time and explicit Push preferences", () => {
  show();
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  expect(checkbox("Browser push for Planning")).toBeDisabled();
  fireEvent.click(checkbox("Remind me about timed slots"));
  fireEvent.click(button("Add a reminder"));
  fireEvent.click(button("Add a reminder"));
  expect(screen.queryByRole("button", { name: "Add a reminder" })).not.toBeInTheDocument();
  fireEvent.click(button("Remove reminder 1"));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Reminder 2 in minutes" }), {
    target: { value: "30" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Reminder 3 in minutes" }), {
    target: { value: "30" },
  });
  fireEvent.click(checkbox("Morning summary"));
  fireEvent.change(screen.getByLabelText("Summary time in your time zone"), {
    target: { value: "06:45" },
  });
  fireEvent.click(checkbox("Allow browser push"));
  fireEvent.click(checkbox("Browser push for Planning"));
  fireEvent.click(checkbox("Show notification content on the lock screen"));
  fireEvent.change(screen.getByRole("combobox", { name: "Unread badge" }), {
    target: { value: "off" },
  });
  fireEvent.click(button("Save"));
  expect(screen.getByRole("status")).toHaveTextContent("Notification settings saved.");
  expect(
    screen.getAllByRole("spinbutton").map((offset) => (offset as HTMLInputElement).value),
  ).toEqual(["30", "0"]);
  expect(hooks.mutate.mock.lastCall?.[0]).toEqual({
    type: "settings",
    settings: {
      push_enabled: true,
      badge: "off",
      show_content_on_lock_screen: true,
      categories: {
        planning: { web_push: true },
        tracking: { web_push: true },
        system: { web_push: false },
      },
      reminders_enabled: true,
      reminder_offsets_minutes: [30, 0],
      morning_digest_enabled: true,
      morning_digest_time: "06:45",
    },
  });
  fireEvent.click(checkbox("Allow browser push"));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(checkbox("Browser push for Planning")).toBeDisabled();
});

it("acknowledges test Push delivery only for a matching notification received by this browser", async () => {
  const refetch = vi.fn();
  hooks.devices.mockReturnValue({
    data: [{ id: "browser", created_at: "2026-03-08T10:00:00Z" }],
    refetch,
  });
  const prefs = {
    ...initial,
    push_enabled: true,
    categories: { ...initial.categories, system: { web_push: true } },
  };
  const { user } = show(prefs);
  expect(within(screen.getByRole("listitem")).getByText("Mar 8, 2026")).toBeVisible();
  await user.click(button("Send test notification"));
  expect(screen.getByRole("status")).toHaveTextContent("Check a subscribed browser");
  function deliver(data: unknown) {
    act(() => {
      browser.dispatchEvent(new MessageEvent("message", { data }));
    });
  }
  deliver(null);
  deliver({ type: "timeTestPushReceived", id: 22 });
  deliver({ type: "unrelatedMessage", id: "test-id" });
  deliver({ type: "timeTestPushReceived", id: "another-id" });
  expect(screen.getByRole("status")).toHaveTextContent("Check a subscribed browser");
  deliver({ type: "timeTestPushReceived", id: "test-id" });
  expect(screen.getByRole("status")).toHaveTextContent(
    "This browser received the test notification.",
  );
  expect(hooks.mutate.mock.lastCall?.[0]).toEqual({ type: "test" });
  expect(refetch).not.toHaveBeenCalled();
});

it("reports inbox-only test delivery and refreshes the browser list on successful registration", async () => {
  const refetch = vi.fn(() => {
    hooks.devices.mockReturnValue({
      data: [{ id: "browser", created_at: "2026-03-08T10:00:00Z" }],
      refetch,
    });
  });
  hooks.devices.mockReturnValue({ data: [], refetch });
  hooks.register.mockResolvedValueOnce("denied");
  const { user, refresh } = show();
  expect(screen.getByText("No browsers are subscribed yet.")).toBeVisible();
  await user.click(button("Send test notification"));
  expect(screen.getByRole("status")).toHaveTextContent(/^Test notification sent to your inbox\.$/);
  await user.click(button("Enable on this browser"));
  expect(screen.getByText("Enable notifications in your browser’s site settings.")).toBeVisible();
  expect(refetch).not.toHaveBeenCalled();
  await user.click(button("Enable on this browser"));
  refresh();
  expect(screen.getByText("This browser is subscribed.")).toBeVisible();
  expect(screen.getByRole("listitem")).toHaveTextContent("Browser registration · Mar 8, 2026");
  expect(refetch).toHaveBeenCalledOnce();
});

it("distinguishes device, test-delivery and save failures, and holds pending controls disabled", async () => {
  hooks.devices.mockReturnValue({ isError: true });
  hooks.mutate.mockImplementation((action: NoticeAction) => {
    hooks.mutation.mockReturnValue({ mutate: hooks.mutate, isError: true, variables: action });
  });
  const { user, refresh } = show();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load browser subscriptions.");
  await user.click(button("Send test notification"));
  refresh();
  expect(screen.getByText("Could not send the test notification.")).toBeVisible();
  await user.click(button("Save"));
  refresh();
  expect(screen.getByText("Could not save this notification change.")).toBeVisible();
  expect(screen.queryByText("Could not send the test notification.")).not.toBeInTheDocument();
  hooks.mutation.mockReturnValue({ mutate: hooks.mutate, isPending: true });
  refresh();
  expect(button("Save")).toBeDisabled();
  expect(button("Send test notification")).toBeDisabled();
});

it("keeps inbox test delivery available while browser subscriptions are unavailable", () => {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: undefined });
  hooks.devices.mockReturnValue({ isPending: true });
  const { unmount } = show({
    ...initial,
    push_enabled: true,
    categories: { ...initial.categories, system: { web_push: true } },
  });
  fireEvent.click(button("Send test notification"));
  expect(screen.getByRole("status")).toHaveTextContent(/^Test notification sent to your inbox\.$/);
  unmount();
});

it.each([
  [false, true, true],
  [true, false, true],
  [true, true, false],
] as const)(
  "shows inbox-only test delivery unless all three browser requirements hold",
  (enabled, system, hasDevice) => {
    hooks.devices.mockReturnValue({
      data: hasDevice ? [{ id: "browser", created_at: "2026-03-08T10:00:00Z" }] : [],
    });
    show({
      ...initial,
      push_enabled: enabled,
      categories: { ...initial.categories, system: { web_push: system } },
    });
    fireEvent.click(button("Send test notification"));
    expect(screen.getByRole("status")).toHaveTextContent(/^Test notification sent to your inbox.$/);
  },
);

it("releases the service-worker listener and never turns a save into a delivery acknowledgement", () => {
  const add = vi.spyOn(browser, "addEventListener");
  const remove = vi.spyOn(browser, "removeEventListener");
  try {
    const { unmount } = show();
    const listener = add.mock.calls.find(([type]) => type === "message")?.[1];
    expect(listener).toEqual(expect.any(Function));
    // DispatchEvent reports listener errors outside its caller. Exercise malformed messages directly too.
    if (typeof listener !== "function") throw new Error("Missing message listener");
    expect(() => listener.call(browser, new MessageEvent("message", { data: null }))).not.toThrow();
    fireEvent.click(button("Send test notification"));
    fireEvent.click(button("Save"));
    act(() => {
      browser.dispatchEvent(new MessageEvent("message", { data: null }));
      browser.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "timeTestPushReceived", id: "test-id" },
        }),
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent(messages.time.inbox.saved);
    unmount();
    expect(remove).toHaveBeenCalledWith("message", listener);
  } finally {
    add.mockRestore();
    remove.mockRestore();
  }
});

it("keeps the enable button disabled while browser permission is being requested", async () => {
  const pending = Promise.withResolvers<string>();
  const refetch = vi.fn();
  hooks.devices.mockReturnValue({ data: [], refetch });
  hooks.register.mockReturnValueOnce(pending.promise);
  show();
  const enable = button("Enable on this browser");
  fireEvent.click(enable);
  expect(enable).toBeDisabled();
  await act(async () => pending.resolve("registered"));
  expect(enable).toBeEnabled();
  expect(screen.getByText("This browser is subscribed.")).toBeVisible();
  expect(refetch).toHaveBeenCalledOnce();
});
