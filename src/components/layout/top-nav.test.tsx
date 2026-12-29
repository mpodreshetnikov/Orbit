import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "@/stores/ui-store";
import { TopNav } from "./top-nav";

const nav = vi.hoisted(() => ({ pathname: "/health", push: vi.fn(), refresh: vi.fn() }));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav,
}));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { email: "alex@example.test" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signOut: async () => {},
    },
  }),
}));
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
  const view = render(<TopNav />);
  await waitFor(() => expect(screen.getByRole("button", { name: "nav.profile" })).toBeEnabled());
  return { user, rerender: view.rerender };
}

function expectDestination(name: string, href: string) {
  expect(screen.getByRole("menuitem", { name })).toHaveAttribute("href", href);
}

describe("TopNav", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    expectDestination("nav.time", "/time");
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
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
