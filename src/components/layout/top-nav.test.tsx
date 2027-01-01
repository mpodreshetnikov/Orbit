import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "@/stores/ui-store";
import { TopNav } from "./top-nav";

const nav = vi.hoisted(() => ({ pathname: "/health", push: vi.fn(), refresh: vi.fn() }));
const access = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  userId: "user-1" as string | null,
  change: (_userId: string | null) => {},
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav,
}));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => `latest-${access.userId}`,
    global: { fetch: access.fetch },
  });
  function session() {
    return access.userId
      ? {
          user: { id: access.userId, email: "alex@example.test" },
          access_token: `session-${access.userId}`,
        }
      : null;
  }
  const listeners = new Set<(event: string, value: ReturnType<typeof session>) => void>();
  access.change = (userId) => {
    access.userId = userId;
    listeners.forEach((listener) => listener(userId ? "SIGNED_IN" : "SIGNED_OUT", session()));
  };
  return {
    createClient: () => ({
      from: db.from.bind(db),
      auth: {
        getUser: async () => ({ data: { user: session()?.user } }),
        getSession: async () => ({ data: { session: session() } }),
        onAuthStateChange: (
          listener: (event: string, value: ReturnType<typeof session>) => void,
        ) => {
          listeners.add(listener);
          listener("INITIAL_SESSION", session());
          return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } };
        },
        signOut: async () => {},
      },
    }),
  };
});
vi.mock("@/hooks", () => ({
  useCurrentUser: () => ({ data: { id: "user-1" } }),
  usePersons: () => ({
    data: [
      { id: "person-1", auth_user_id: "user-1", name: "Alex", kind: "human" },
      { id: "person-2", name: "Sam", kind: "human" },
    ],
  }),
}));
vi.mock("@/components/measurements/add-measurement-dialog", () => ({
  AddMeasurementDialog: ({
    open,
    onOpenChange,
    personId,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    personId: string | null;
  }) => (
    <dialog open={open} aria-label="Measurement" data-person-id={personId}>
      <button onClick={() => onOpenChange(false)}>Close</button>
    </dialog>
  ),
}));

async function show(pathname: string) {
  nav.pathname = pathname;
  const user = userEvent.setup();
  const cache = new QueryClient();
  const view = render(<TopNav />, {
    wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "nav.profile" })).toBeEnabled());
  return { cache, user, rerender: view.rerender };
}

function expectDestination(name: string, href: string) {
  expect(screen.getByRole("menuitem", { name })).toHaveAttribute("href", href);
}

describe("TopNav", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.userId = "user-1";
    access.fetch.mockImplementation(async () => Response.json([{ id: "family" }]));
    useUIStore.getState().setSelectedPersonId("person-1");
  });

  it("updates the selected person from the health menu", async () => {
    const { user } = await show("/health/records");
    await user.click(screen.getByRole("button", { name: "Alex" }));
    await user.click(screen.getByRole("menuitem", { name: "Sam" }));
    expect(useUIStore.getState().selectedPersonId).toBe("person-2");
    expect(screen.getByRole("button", { name: "Sam" })).toBeVisible();
  });

  it("opens the health measurement dialog for the selected person and accepts dismissal", async () => {
    useUIStore.getState().setSelectedPersonId("person-2");
    const { user } = await show("/health/records");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "nav.quickCreate" }));
    expect(screen.queryByText("nav.medicalRecord")).not.toBeInTheDocument();
    expect(screen.queryByText("money.addTransaction")).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "nav.measurement" }));
    expect(screen.getByRole("dialog", { name: "Measurement" })).toHaveAttribute(
      "data-person-id",
      "person-2",
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the two medication creation flows distinct in Health", async () => {
    const { user } = await show("/health");
    await user.click(screen.getByRole("button", { name: "nav.quickCreate" }));
    await user.click(screen.getByRole("menuitem", { name: "nav.medication" }));
    expectDestination("nav.regularMedication", "/health/medications/new?kind=regular");
    expectDestination("nav.oneTimeMedication", "/health/medications/new?kind=one_time");
  });

  it("offers Money creation routes and rules without medical actions", async () => {
    const { user } = await show("/money/rules");
    expect(screen.getByRole("button", { name: "nav.money" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Alex" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "nav.quickCreate" }));
    expectDestination("money.addTransaction", "/money/transactions/new");
    expectDestination("money.addAccount", "/money/accounts?new=1");
    expectDestination("money.addCategory", "/money/categories?new=1");
    expectDestination("money.rules", "/money/rules");
    expect(screen.queryByText("nav.measurement")).not.toBeInTheDocument();
    expect(screen.queryByText("nav.medication")).not.toBeInTheDocument();
  });

  it("removes health controls and any open measurement dialog when entering Time", async () => {
    const { user, rerender } = await show("/health");
    await user.click(screen.getByRole("button", { name: "nav.quickCreate" }));
    await user.click(screen.getByRole("menuitem", { name: "nav.measurement" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    nav.pathname = "/time/teams";
    rerender(<TopNav />);
    expect(screen.getByRole("button", { name: "nav.time" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "nav.quickCreate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alex" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
  });

  it("preserves section switching and the home link from Time", async () => {
    const { user } = await show("/time");
    expect(screen.getByRole("link", { name: "app.name" })).toHaveAttribute("href", "/");
    await user.click(screen.getByRole("button", { name: "nav.time" }));
    expectDestination("nav.health", "/health");
    expectDestination("nav.money", "/money");
    await screen.findByRole("menuitem", { name: "nav.time" });
    expectDestination("nav.time", "/time");
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
  });

  it("offers Time to members from Health after one scoped workspace read", async () => {
    const { user } = await show("/health");
    await user.click(screen.getByRole("button", { name: "nav.health" }));
    expect(await screen.findByRole("menuitem", { name: "nav.time" })).toHaveAttribute(
      "href",
      "/time",
    );
    expect(access.fetch).toHaveBeenCalledOnce();
    const [[input, init]] = access.fetch.mock.calls;
    expect(String(input)).toBe(
      "https://orbit.test/rest/v1/time_workspaces?select=id&mode=eq.family&limit=1",
    );
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-user-1");
  });

  it("keeps Health and Money reachable from a direct Time URL without membership", async () => {
    access.fetch.mockImplementation(async () => Response.json([]));
    const { cache, user } = await show("/time");
    await waitFor(() =>
      expect(cache.getQueryData(["time-navigation-access", "user-1"])).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "nav.time" }));
    expectDestination("nav.health", "/health");
    expectDestination("nav.money", "/money");
    expect(screen.queryByRole("menuitem", { name: "nav.time" })).not.toBeInTheDocument();
  });

  it("keeps the existing app menu usable when the Time schema is unavailable", async () => {
    access.fetch.mockImplementation(async () =>
      Response.json({ code: "PGRST205" }, { status: 404 }),
    );
    const { cache, user } = await show("/money");
    await waitFor(() =>
      expect(cache.getQueryState(["time-navigation-access", "user-1"])?.status).toBe("error"),
    );
    await user.click(screen.getByRole("button", { name: "nav.money" }));
    expectDestination("nav.health", "/health");
    expectDestination("nav.money", "/money");
    expect(screen.queryByRole("menuitem", { name: "nav.time" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hides access on account switch and ignores a pending result after sign-out", async () => {
    const { user } = await show("/health");
    await user.click(screen.getByRole("button", { name: "nav.health" }));
    expect(await screen.findByRole("menuitem", { name: "nav.time" })).toBeVisible();

    let finish!: (response: Response) => void;
    access.fetch.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    act(() => access.change("user-2"));
    expect(screen.queryByRole("menuitem", { name: "nav.time" })).not.toBeInTheDocument();
    await waitFor(() => expect(access.fetch).toHaveBeenCalledTimes(2));
    const [, init] = access.fetch.mock.calls[1];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-user-2");

    act(() => access.change(null));
    await act(async () => finish(Response.json([{ id: "family" }])));
    expect(init?.signal?.aborted).toBe(true);
    expect(screen.queryByRole("menuitem", { name: "nav.time" })).not.toBeInTheDocument();
  });

  it("keeps global settings and profile sign-out usable from Time", async () => {
    const { user } = await show("/time");
    await user.click(screen.getByRole("button", { name: "nav.settings" }));
    expect(screen.getByText("settings.theme")).toBeVisible();
    expect(screen.getByText("settings.language")).toBeVisible();
    expectDestination("settings.appSettings", "/settings");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "nav.profile" }));
    expect(screen.getByText("alex@example.test")).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "nav.logout" }));
    await waitFor(() => expect(useUIStore.getState().selectedPersonId).toBeNull());
    expect(nav.push).toHaveBeenCalledWith("/login");
    expect(nav.refresh).toHaveBeenCalledOnce();
  });
});
