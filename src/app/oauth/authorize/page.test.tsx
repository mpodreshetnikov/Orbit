import React from "react";
import { render, screen, within } from "@testing-library/react";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyConsentToken } from "@/lib/mcp/crypto";
import type { OAuthClientRow } from "@/lib/mcp/oauth-store";
import messages from "@/messages/en.json";
import AuthorizePage from "./page";

const io = vi.hoisted(() => ({ getClient: vi.fn(), user: vi.fn(), rpc: vi.fn() }));

vi.mock("@/lib/mcp/oauth-store", () => ({ getClient: io.getClient }));
vi.mock("@/lib/supabase-server", () => ({
  getCurrentUser: io.user,
  createServerSupabaseClient: async () => ({ rpc: io.rpc }),
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("@/messages/en.json");
  return {
    getTranslations: async () =>
      createTranslator({ locale: "en", messages, namespace: "oauthConsent" }),
  };
});

const secret = "consent-page-fixture";
const redirectUri = "https://connector.example.test/callback?existing=kept";
const actor = { id: "actor", email: "actor@example.test" };
const client: OAuthClientRow = {
  client_id: "registered-client",
  client_name: "Planning Assistant",
  redirect_uris: [redirectUri],
  grant_types: ["authorization_code"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  scope: "time:read time:draft health:read",
  disabled_at: null,
  created_at: "2026-09-07T12:00:00Z",
};
const request = {
  client_id: client.client_id,
  redirect_uri: redirectUri,
  response_type: "code",
  code_challenge_method: "S256",
  code_challenge: "C".repeat(43),
  scope: "time:read time:draft",
  state: "correlate + save",
  resource: "https://orbit.test/api/mcp",
};
const t = messages.oauthConsent;

function page(overrides: Record<string, string | string[] | undefined> = {}) {
  return AuthorizePage({ searchParams: Promise.resolve({ ...request, ...overrides }) });
}

async function view(overrides?: Parameters<typeof page>[0]) {
  const result = await page(overrides);
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {result}
    </NextIntlClientProvider>,
  );
}

function consentFields() {
  const form = screen.getByRole("button", { name: t.approve }).closest("form");
  if (!form) throw new Error("Cannot submit consent without a form");
  expect(form).toHaveAttribute("action", "/api/oauth/authorize/decision");
  expect(form).toHaveAttribute("method", "POST");
  const { consent_token, ...fields } = Object.fromEntries(new FormData(form));
  return { fields, token: String(consent_token) };
}

const payload = {
  clientId: client.client_id,
  redirectUri,
  scope: request.scope,
  state: request.state,
  codeChallenge: request.code_challenge,
  resource: request.resource,
};

beforeEach(() => {
  vi.stubEnv("MCP_SERVER_ENABLED", "1");
  vi.stubEnv("MCP_TIME_ENABLED", "1");
  vi.stubEnv("MCP_OAUTH_SIGNING_SECRET", secret);
  io.getClient.mockReset().mockResolvedValue(client);
  io.user.mockReset().mockResolvedValue(actor);
  io.rpc.mockReset().mockResolvedValue({ data: [], error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe("OAuth consent page", () => {
  it("uses the not-found page when MCP is disabled", async () => {
    vi.stubEnv("MCP_SERVER_ENABLED", "0");
    await expect(page()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(io.getClient).not.toHaveBeenCalled();
  });

  it.each([
    [{ client_id: [] }, "Missing client_id."],
    [
      { redirect_uri: "https://unregistered.example.test/callback" },
      "redirect_uri does not match any URI registered for this client.",
    ],
  ] satisfies [Parameters<typeof page>[0], string][])(
    "renders an inline error for untrusted request %j",
    async (params, error) => {
      await view(params);
      expect(screen.getByRole("heading", { name: t.errors.invalidRequest })).toBeVisible();
      expect(screen.getByText(error)).toBeVisible();
      expect(screen.queryByRole("button", { name: t.approve })).not.toBeInTheDocument();
    },
  );

  it("preserves client query parameters and state when redirecting a protocol error", async () => {
    const error: unknown = await page({ response_type: "token" }).catch(
      (failure: unknown) => failure,
    );
    if (!isRedirectError(error))
      throw new Error("Expected an OAuth redirect to the registered URI");
    const redirected = new URL(getURLFromRedirectError(error));
    expect(redirected.origin + redirected.pathname).toBe("https://connector.example.test/callback");
    expect(Object.fromEntries(redirected.searchParams)).toEqual({
      existing: "kept",
      error: "unsupported_response_type",
      error_description: "Only the authorization code flow is supported.",
      state: request.state,
    });
  });

  it.each([null, { id: "actor", email: null }])(
    "requires a user with an email before issuing consent",
    async (user) => {
      io.user.mockResolvedValue(user);
      await view();
      expect(screen.getByRole("heading", { name: t.errors.notSignedIn })).toBeVisible();
      expect(screen.getByText(t.errors.signInToConnect)).toBeVisible();
      expect(screen.queryByRole("button", { name: t.approve })).not.toBeInTheDocument();
    },
  );

  it.each([[], null].map((data) => ({ data })))(
    "shows the Time eligibility requirement without an eligible team",
    async ({ data }) => {
      io.rpc.mockResolvedValue({ data, error: data ? null : { code: "42501" } });
      await view();
      expect(screen.getByRole("heading", { name: t.errors.timeUnavailable })).toBeVisible();
      expect(screen.getByText(t.errors.signInToTimeTeam)).toBeVisible();
      expect(screen.queryByRole("button", { name: t.approve })).not.toBeInTheDocument();
    },
  );

  it("lists eligible teams and signs this user's exact Time consent selection options", async () => {
    io.rpc.mockResolvedValue({
      data: [
        { team_id: "design", team_name: "Design", workspace_name: "Orbit" },
        { team_id: "research", team_name: "Research", workspace_name: "Orbit" },
      ],
      error: null,
    });
    await view({ scope: ["  time:read\t\n time:draft  ", "health:read"] });
    const picker = screen.getByRole("combobox", { name: t.timeTeam });
    expect(picker).toBeRequired();
    expect(picker).toHaveValue("");
    expect(within(picker).getByRole("option", { name: t.chooseTeam })).toBeDisabled();
    expect(within(picker).getByRole("option", { name: "Orbit · Design" })).toHaveValue("design");
    expect(within(picker).getByRole("option", { name: "Orbit · Research" })).toHaveValue(
      "research",
    );
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      t.scopes.timeRead,
      t.scopes.timeDraft,
    ]);
    const { fields, token } = consentFields();
    expect(fields).toEqual({
      client_id: request.client_id,
      redirect_uri: redirectUri,
      scope: request.scope,
      code_challenge: request.code_challenge,
      state: request.state,
      resource: request.resource,
      time_team_id: "",
      time_team_options: "design,research",
    });
    const signed = { ...payload, timeConsent: { userId: actor.id, teams: "design,research" } };
    expect(verifyConsentToken(token, signed, secret)).toBe(true);
    expect(
      verifyConsentToken(
        token,
        { ...signed, timeConsent: { userId: "another-user", teams: "design,research" } },
        secret,
      ),
    ).toBe(false);
  });

  it("renders a non-Time request with a fallback name and omits the Time team picker", async () => {
    io.getClient.mockResolvedValue({ ...client, client_name: null });
    await view({ scope: "health:read", state: undefined, resource: undefined });
    expect(screen.getByText("Connect An MCP client?")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: t.timeTeam })).not.toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent(t.scopes.healthRead);
    const { fields, token } = consentFields();
    expect(fields).toEqual({
      client_id: request.client_id,
      redirect_uri: redirectUri,
      scope: "health:read",
      code_challenge: request.code_challenge,
    });
    expect(
      verifyConsentToken(
        token,
        { ...payload, scope: "health:read", state: null, resource: null },
        secret,
      ),
    ).toBe(true);
    expect(io.rpc).not.toHaveBeenCalled();
  });
});
