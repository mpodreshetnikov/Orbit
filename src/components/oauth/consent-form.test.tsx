import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import en from "@/messages/en.json";
import ru from "@/messages/ru.json";
import { ConsentForm, type ConsentFormProps } from "./consent-form";

function renderForm(overrides: Partial<ConsentFormProps> = {}, locale: "en" | "ru" = "en") {
  const props: ConsentFormProps = {
    clientName: "Claude",
    redirectHost: "claude.ai",
    userEmail: "someone@example.com",
    scopes: [
      { scope: "health:read", description: "View your health data." },
      { scope: "health:write", description: "Add and update health data." },
    ],
    clientId: "mcp_test_client",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    scopeValue: "health:read health:write",
    state: "state-value",
    codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    resource: "https://example.com/api/mcp",
    consentToken: "consent-token",
    ...overrides,
  };

  const messages = locale === "ru" ? ru : en;
  const result = render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <ConsentForm {...props} />
    </NextIntlClientProvider>,
  );
  const form = result.container.querySelector("form");
  if (!form) {
    throw new Error("consent form did not render a form element");
  }

  // Listen on `document`, not on the form: React delegates its own onSubmit to
  // the root container, so a listener on the form itself would run first and
  // count submissions the component goes on to cancel. Anything still
  // un-prevented by the time it reaches here is a submission the browser would
  // actually have sent.
  const submissions: boolean[] = [];
  const onSubmit = vi.fn((event: Event) => {
    submissions.push(!event.defaultPrevented);
    // jsdom cannot navigate, so stop the default action here.
    event.preventDefault();
  });
  document.addEventListener("submit", onSubmit);
  onTestFinished(() => document.removeEventListener("submit", onSubmit));

  const sent = () => submissions.filter(Boolean).length;

  return { form, sent };
}

describe("ConsentForm", () => {
  it.each(["approve", "deny"] as const)(
    "shows pending feedback on the %s submission",
    async (decision) => {
      const user = userEvent.setup();
      const { form, sent } = renderForm();
      const buttons = {
        approve: screen.getByRole("button", { name: /approve/i }),
        deny: screen.getByRole("button", { name: /deny/i }),
      };
      const selected = buttons[decision];
      const other = buttons[decision === "approve" ? "deny" : "approve"];

      expect(form).toHaveAttribute("aria-busy", "false");
      for (const button of [selected, other]) {
        expect(button).toHaveAttribute("aria-disabled", "false");
        expect(button.querySelector("svg.animate-spin")).not.toBeInTheDocument();
      }

      await user.click(selected);

      expect(sent()).toBe(1);
      expect(form).toHaveAttribute("aria-busy", "true");
      expect(selected).toHaveAttribute("aria-disabled", "true");
      expect(other).toHaveAttribute("aria-disabled", "true");
      expect(selected.querySelector("svg.animate-spin")).toBeInTheDocument();
      expect(other.querySelector("svg.animate-spin")).not.toBeInTheDocument();
    },
  );

  it("handles a submission without a submitter as the default decision", () => {
    const { form, sent } = renderForm();
    const approve = screen.getByRole("button", { name: /approve/i });
    const deny = screen.getByRole("button", { name: /deny/i });

    fireEvent(form, new SubmitEvent("submit", { bubbles: true, cancelable: true }));

    expect(sent()).toBe(1);
    expect(form).toHaveAttribute("aria-busy", "true");
    expect(approve.querySelector("svg.animate-spin")).toBeInTheDocument();
    expect(deny.querySelector("svg.animate-spin")).not.toBeInTheDocument();
  });

  it("waits for a team selection before submitting or showing a spinner", async () => {
    const user = userEvent.setup();
    const { form, sent } = renderForm({
      scopeValue: "time:read",
      timeTeams: [{ team_id: "team-1", team_name: "Operations", workspace_name: "Orbit" }],
    });
    const approve = screen.getByRole("button", { name: /approve/i });
    await user.click(approve);
    expect(sent()).toBe(0);
    expect(form).toHaveAttribute("aria-busy", "false");
    await user.selectOptions(screen.getByRole("combobox", { name: "Time team" }), "team-1");
    await user.click(approve);
    expect(sent()).toBe(1);
    expect(form).toHaveAttribute("aria-busy", "true");
  });

  it("allows the browser to skip team validation when denying Time consent", () => {
    renderForm({
      scopeValue: "time:read",
      timeTeams: [{ team_id: "team-1", team_name: "Operations", workspace_name: "Orbit" }],
    });
    expect(screen.getByRole("button", { name: /deny/i })).toHaveAttribute("formnovalidate");
    expect(screen.getByRole("combobox", { name: "Time team" })).toBeRequired();
  });

  it("renders the Russian Time prompt with the account, redirect destination and team intact", () => {
    renderForm(
      {
        scopeValue: "time:read",
        scopes: [{ scope: "time:read", description: ru.oauthConsent.scopes.timeRead }],
        timeTeams: [{ team_id: "team-1", team_name: "Работа", workspace_name: "Семья" }],
      },
      "ru",
    );

    expect(screen.getByText("Подключить Claude?")).toBeVisible();
    expect(screen.getByText("someone@example.com")).toBeVisible();
    expect(screen.getByText("claude.ai")).toBeVisible();
    expect(
      screen.getByText("Читать данные раздела «Время», доступные выбранной команде."),
    ).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Команда «Времени»" })).toBeRequired();
    expect(screen.getByRole("option", { name: "Семья · Работа" })).toHaveValue("team-1");
    expect(screen.getByRole("button", { name: "Разрешить" })).toHaveValue("approve");
  });

  // Regression: the buttons used to set `disabled` from their own onClick. React
  // re-rendered them as disabled before the browser ran the form's activation
  // behaviour, so the form was never submitted and the consent screen hung on a
  // spinner forever.
  it("leaves the clicked button enabled so the submission is not cancelled", async () => {
    const user = userEvent.setup();
    renderForm();

    const approve = screen.getByRole("button", { name: /approve/i });
    await user.click(approve);

    expect(approve).not.toBeDisabled();
    expect(approve).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps the decision value on the submitting button", async () => {
    const user = userEvent.setup();
    renderForm();

    const approve = screen.getByRole("button", { name: /approve/i });
    await user.click(approve);

    // A disabled control is barred from submission, which would drop `decision`
    // from the payload and turn an approval into a denial.
    expect(approve).toHaveAttribute("name", "decision");
    expect(approve).toHaveAttribute("value", "approve");
    expect(approve).not.toBeDisabled();
  });

  it("ignores a second click once a submission is in flight", async () => {
    const user = userEvent.setup();
    const { sent } = renderForm();

    const approve = screen.getByRole("button", { name: /approve/i });
    await user.click(approve);
    await user.click(approve);
    await user.click(screen.getByRole("button", { name: /deny/i }));

    expect(sent()).toBe(1);
  });

  it("carries the OAuth parameters as hidden fields", () => {
    const { form } = renderForm();
    const value = (name: string) =>
      form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;

    expect(value("client_id")).toBe("mcp_test_client");
    expect(value("redirect_uri")).toBe("https://claude.ai/api/mcp/auth_callback");
    expect(value("scope")).toBe("health:read health:write");
    expect(value("code_challenge")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(value("consent_token")).toBe("consent-token");
    expect(value("state")).toBe("state-value");
    expect(value("resource")).toBe("https://example.com/api/mcp");
  });

  it("omits optional fields that were not supplied", () => {
    const { form } = renderForm({ state: null, resource: null });

    expect(form.querySelector('input[name="state"]')).toBeNull();
    expect(form.querySelector('input[name="resource"]')).toBeNull();
  });
});
