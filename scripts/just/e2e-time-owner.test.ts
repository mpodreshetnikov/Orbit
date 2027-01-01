import { describe, expect, it, vi } from "vitest";
import { seedTimeOwner, shouldSeedTimeOwner } from "./e2e-time-owner.cjs";

const EMAIL = "e2e-time-owner@example.test";
const OWNER_ID = "28c2d0bd-f668-4ce0-84bb-de271d67ab0b";
const stack = {
  API_URL: "http://127.0.0.1:54321",
  ANON_KEY: "local-anon",
  SERVICE_ROLE_KEY: "local-service-role",
};

function fixture() {
  const env = {
    CI: "true",
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    GITHUB_JOB: "quality-gates",
    E2E_SEED_TIME_OWNER: "1",
    E2E_TIME_OWNER_EMAIL: "",
    E2E_BASE_URL: "http://127.0.0.1:3100",
    NEXT_PUBLIC_SUPABASE_URL: stack.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: stack.SERVICE_ROLE_KEY,
  };
  const createUser = vi.fn().mockResolvedValue({ error: null });
  const generateLink = vi.fn().mockResolvedValue({
    error: null,
    data: { properties: { hashed_token: "local-magic-link" } },
  });
  const verifyOtp = vi.fn().mockResolvedValue({
    error: null,
    data: { user: { id: OWNER_ID, email: EMAIL }, session: {} },
  });
  const connect = vi
    .fn()
    .mockReturnValue({ auth: { admin: { createUser, generateLink }, verifyOtp } });
  const spawn = vi.fn().mockReturnValue({ status: 0 });
  return { env, connect, spawn, createUser, generateLink, verifyOtp };
}

describe("Time owner fixture", () => {
  it("leaves a developer's existing Time owner configuration alone without the opt-in", async () => {
    const deps = fixture();
    const env = { ...deps.env, E2E_SEED_TIME_OWNER: "", E2E_TIME_OWNER_EMAIL: "dev@example.com" };
    await seedTimeOwner(stack, "orbit", { ...deps, env });
    expect(env.E2E_TIME_OWNER_EMAIL).toBe("dev@example.com");
    expect(deps.connect).not.toHaveBeenCalled();
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  it.each(["CI", "GITHUB_ACTIONS", "RUNNER_ENVIRONMENT", "GITHUB_JOB"])(
    "rejects an opt-in without the expected %s",
    (name) => {
      expect(() => shouldSeedTimeOwner({ ...fixture().env, [name]: "" })).toThrow(/Quality Gates/);
    },
  );

  it.each([
    { E2E_BASE_URL: "https://example.test" },
    { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54391" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co" },
    { SUPABASE_SERVICE_ROLE_KEY: "other-key" },
    { E2E_TIME_OWNER_EMAIL: "dev@example.com" },
  ])("rejects unsafe or mismatched configuration before any writes (%o)", async (changes) => {
    const deps = fixture();
    const env = { ...deps.env, ...changes };
    await expect(seedTimeOwner(stack, "orbit", { ...deps, env })).rejects.toThrow(
      /local E2E stack/,
    );
    expect(deps.connect).not.toHaveBeenCalled();
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  it("rejects a public API host even when the status and browser configuration agree", async () => {
    const deps = fixture();
    const API_URL = "https://project.supabase.co";
    deps.env.NEXT_PUBLIC_SUPABASE_URL = API_URL;
    await expect(seedTimeOwner({ ...stack, API_URL }, "orbit", deps)).rejects.toThrow(
      /local E2E stack/,
    );
    expect(deps.connect).not.toHaveBeenCalled();
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  it("signs in the reserved email and verifies bootstrap of the same Auth subject in Postgres", async () => {
    const deps = fixture();
    await seedTimeOwner(stack, "orbit", deps);

    expect(deps.createUser).toHaveBeenCalledWith({ email: EMAIL, email_confirm: true });
    expect(deps.generateLink).toHaveBeenCalledWith({ type: "magiclink", email: EMAIL });
    expect(deps.verifyOtp).toHaveBeenCalledWith({
      type: "magiclink",
      token_hash: "local-magic-link",
    });
    expect(deps.connect).toHaveBeenNthCalledWith(1, stack.API_URL, stack.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect(deps.connect).toHaveBeenNthCalledWith(2, stack.API_URL, stack.ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect(deps.spawn).toHaveBeenCalledWith(
      "docker",
      expect.arrayContaining([
        "unix:///var/run/docker.sock",
        "supabase_db_orbit",
        "ON_ERROR_STOP=1",
      ]),
      { encoding: "utf8", input: expect.stringContaining(OWNER_ID) },
    );
    expect(deps.spawn.mock.calls[0][2].input).toContain(
      "public.time_bootstrap_family(owner_email)",
    );
    expect(deps.verifyOtp.mock.invocationCallOrder[0]).toBeLessThan(
      deps.spawn.mock.invocationCallOrder[0],
    );
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe(EMAIL);
  });

  it("retries sign-in and checks the owner when the account already exists", async () => {
    const deps = fixture();
    deps.createUser.mockResolvedValue({ error: { code: "email_exists" } });
    await seedTimeOwner(stack, "orbit", deps);
    expect(deps.verifyOtp).toHaveBeenCalledOnce();
    expect(deps.spawn.mock.calls[0][2].input).toContain("ON CONFLICT DO NOTHING");
    expect(deps.spawn.mock.calls[0][2].input).toContain(
      "WHERE email = owner_email AND auth_user_id IS NULL",
    );
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe(EMAIL);
  });

  it("fails without enabling Playwright owner tests when the database rejects the owner", async () => {
    const deps = fixture();
    deps.spawn.mockReturnValue({ status: 1, stderr: "private error details" });
    await expect(seedTimeOwner(stack, "orbit", deps)).rejects.toThrow(
      /^Could not bootstrap and verify the synthetic Time owner in local Postgres$/,
    );
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe("");
  });
});

describe("Time owner fixture failure boundaries", () => {
  it.each(["", "bad/project", "project;other"])(
    "rejects an invalid local project id %j",
    async (projectId) => {
      const deps = fixture();
      await expect(seedTimeOwner(stack, projectId, deps)).rejects.toThrow(/local E2E stack/);
      expect(deps.connect).not.toHaveBeenCalled();
      expect(deps.spawn).not.toHaveBeenCalled();
    },
  );

  it.each([
    "https://127.0.0.1:54321",
    "http://user@127.0.0.1:54321",
    "http://:password@127.0.0.1:54321",
    "http://example.test:54321",
    "not a URL",
    "",
  ])("rejects unsafe API and browser URLs %j before connecting", async (url) => {
    for (const target of ["api", "browser"]) {
      const deps = fixture();
      const vars = target === "api" ? { ...stack, API_URL: url } : stack;
      deps.env.NEXT_PUBLIC_SUPABASE_URL = vars.API_URL;
      if (target === "browser") deps.env.E2E_BASE_URL = url;
      await expect(seedTimeOwner(vars, "orbit", deps)).rejects.toThrow(/local E2E stack/);
      expect(deps.connect).not.toHaveBeenCalled();
      expect(deps.spawn).not.toHaveBeenCalled();
    }
  });

  it("accepts localhost with matching local credentials", async () => {
    const deps = fixture();
    const vars = { ...stack, API_URL: "http://localhost:54321" };
    deps.env.NEXT_PUBLIC_SUPABASE_URL = vars.API_URL;
    deps.env.E2E_BASE_URL = "http://localhost:3100";
    await seedTimeOwner(vars, "orbit", deps);
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe(EMAIL);
    expect(deps.spawn).toHaveBeenCalledOnce();
  });

  it.each(["ANON_KEY", "SERVICE_ROLE_KEY"] as const)(
    "rejects an absent %s even when aliases agree",
    async (key) => {
      const deps = fixture();
      const vars = { ...stack, [key]: "" };
      deps.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = vars.ANON_KEY;
      deps.env.SUPABASE_SERVICE_ROLE_KEY = vars.SERVICE_ROLE_KEY;
      await expect(seedTimeOwner(vars, "orbit", deps)).rejects.toThrow(/local E2E stack/);
      expect(deps.connect).not.toHaveBeenCalled();
    },
  );

  it("rejects a mismatched anonymous alias before connecting", async () => {
    const deps = fixture();
    deps.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "different-local-key";
    await expect(seedTimeOwner(stack, "orbit", deps)).rejects.toThrow(/local E2E stack/);
    expect(deps.connect).not.toHaveBeenCalled();
  });

  it("accepts the second documented duplicate-account response", async () => {
    const deps = fixture();
    deps.createUser.mockResolvedValue({ error: { code: "user_already_exists" } });
    await seedTimeOwner(stack, "orbit", deps);
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe(EMAIL);
    expect(deps.verifyOtp).toHaveBeenCalledOnce();
    expect(deps.spawn).toHaveBeenCalledOnce();
  });

  it("stops after an unexpected Auth creation failure", async () => {
    const deps = fixture();
    deps.createUser.mockResolvedValue({ error: { code: "unexpected", message: "private detail" } });
    await expect(seedTimeOwner(stack, "orbit", deps)).rejects.toThrow(
      /^Could not create the synthetic Time owner in local Auth$/,
    );
    expect(deps.generateLink).not.toHaveBeenCalled();
    expect(deps.spawn).not.toHaveBeenCalled();
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe("");
  });

  it.each([
    { error: { message: "private detail" }, data: { properties: { hashed_token: "token" } } },
    { error: null, data: {} },
    { error: null, data: { properties: {} } },
    { error: null, data: { properties: { hashed_token: "" } } },
  ])("stops before OTP verification for an unusable sign-in link %j", async (result) => {
    const deps = fixture();
    deps.generateLink.mockResolvedValue(result);
    await expect(seedTimeOwner(stack, "orbit", deps)).rejects.toThrow(
      /^Could not create the synthetic Time owner's local sign-in link$/,
    );
    expect(deps.verifyOtp).not.toHaveBeenCalled();
    expect(deps.spawn).not.toHaveBeenCalled();
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe("");
  });

  it.each([
    {
      error: { message: "private detail" },
      data: { user: { id: OWNER_ID, email: EMAIL }, session: {} },
    },
    { error: null, data: { user: { id: OWNER_ID, email: EMAIL }, session: null } },
    { error: null, data: { user: null, session: {} } },
    { error: null, data: { user: { id: OWNER_ID, email: "different@example.test" }, session: {} } },
    { error: null, data: { user: { id: "not-a-uuid", email: EMAIL }, session: {} } },
  ])("does not run SQL after an invalid sign-in result %j", async (result) => {
    const deps = fixture();
    deps.verifyOtp.mockResolvedValue(result);
    await expect(seedTimeOwner(stack, "orbit", deps)).rejects.toThrow(
      /^Could not sign in as the synthetic Time owner in local Auth$/,
    );
    expect(deps.spawn).not.toHaveBeenCalled();
    expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe("");
  });
});

it("accepts the reserved owner address when it is already configured", async () => {
  const deps = fixture();
  deps.env.E2E_TIME_OWNER_EMAIL = EMAIL;
  await seedTimeOwner(stack, "orbit", deps);
  expect(deps.env.E2E_TIME_OWNER_EMAIL).toBe(EMAIL);
  expect(deps.spawn).toHaveBeenCalledOnce();
});
