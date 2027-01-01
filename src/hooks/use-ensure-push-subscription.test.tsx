import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const subscriptionPayload = {
  endpoint: "https://push.example/endpoint",
  keys: { p256dh: "p256dh-key", auth: "auth-key" },
};

const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
const originalStandalone = Object.getOwnPropertyDescriptor(navigator, "standalone");
const originalTouchPoints = Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints");

function stubPushBrowser({
  permission = "granted",
  hasRegistration = false,
  active = true,
  existingSubscription = false,
  subscriptionError,
}: {
  permission?: NotificationPermission;
  hasRegistration?: boolean;
  active?: boolean;
  existingSubscription?: boolean;
  subscriptionError?: Error;
} = {}) {
  const toJSON = vi.fn<() => typeof subscriptionPayload | Partial<typeof subscriptionPayload>>(
    () => subscriptionPayload,
  );
  const unsubscribe = vi.fn(async () => true);
  const subscription = { endpoint: subscriptionPayload.endpoint, toJSON, unsubscribe };
  let activeSubscription: typeof subscription | null = existingSubscription ? subscription : null;
  const subscribe = vi.fn(async () => {
    if (subscriptionError) throw subscriptionError;
    activeSubscription = subscription;
    return subscription;
  });
  const getSubscription = vi.fn(async () => activeSubscription);
  const close = vi.fn();
  const getNotifications = vi.fn<() => Promise<{ close: () => void }[] | undefined>>(async () => [
    { close },
  ]);
  const registration = {
    active: active ? {} : null,
    pushManager: { getSubscription, subscribe },
    getNotifications,
  };
  let registeredWorker = hasRegistration ? registration : null;
  const getRegistration = vi.fn(async () => registeredWorker);
  const register = vi.fn(async () => {
    registeredWorker = registration;
    return registration;
  });
  const serviceWorker = {
    getRegistration,
    register,
    ready: new Promise<typeof registration>(() => {}),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: serviceWorker,
  });

  const requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => "granted");
  vi.stubGlobal("Notification", { permission, requestPermission });
  vi.stubGlobal("PushManager", class PushManagerStub {});

  const requests: Request[] = [];
  const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
    requests.push(new Request(new URL(url, window.location.origin), options));
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetchMock);

  return {
    getRegistration,
    register,
    requestPermission,
    requests,
    subscribe,
    close,
    fetchMock,
    getNotifications,
    getSubscription,
    registration,
    serviceWorker,
    toJSON,
    unsubscribe,
    getRegisteredWorker: () => registeredWorker,
    getActiveSubscription: () => activeSubscription,
  };
}

describe("use-ensure-push-subscription", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-vapid"));

  afterEach(() => {
    if (originalServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", originalServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
    if (originalStandalone) Object.defineProperty(navigator, "standalone", originalStandalone);
    else Reflect.deleteProperty(navigator, "standalone");
    if (originalTouchPoints)
      Object.defineProperty(navigator, "maxTouchPoints", originalTouchPoints);
    else Reflect.deleteProperty(navigator, "maxTouchPoints");
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("does nothing when VAPID key is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", undefined);
    const browser = stubPushBrowser({ permission: "default" });

    const { registerPushSubscription, useEnsurePushSubscription } =
      await import("./use-ensure-push-subscription");
    await expect(registerPushSubscription()).resolves.toBe("notConfigured");
    await act(async () => {
      renderHook(() => useEnsurePushSubscription());
    });

    expect(browser.requestPermission).not.toHaveBeenCalled();
    expect(browser.getRegistration).not.toHaveBeenCalled();
    expect(browser.getRegisteredWorker()).toBeNull();
    expect(browser.requests).toEqual([]);
  });

  it("subscribes and syncs the endpoint and keys to the API", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-vapid");
    const browser = stubPushBrowser();

    const { useEnsurePushSubscription } = await import("./use-ensure-push-subscription");
    renderHook(() => useEnsurePushSubscription());

    await waitFor(() => expect(browser.requests).toHaveLength(1));
    const [request] = browser.requests;
    expect(new URL(request.url).pathname).toBe("/api/push-subscribe");
    expect(request.method).toBe("POST");
    expect(request.headers.get("Content-Type")).toBe("application/json");
    await expect(request.json()).resolves.toEqual(subscriptionPayload);
    expect(browser.requestPermission).not.toHaveBeenCalled();
    expect(browser.register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: "test-vapid",
    });
  });

  it("skips service worker work when notification permission is denied", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-vapid");
    const browser = stubPushBrowser({ permission: "denied" });

    const { useEnsurePushSubscription } = await import("./use-ensure-push-subscription");
    await act(async () => {
      renderHook(() => useEnsurePushSubscription());
    });

    expect(browser.requestPermission).not.toHaveBeenCalled();
    expect(browser.getRegistration).not.toHaveBeenCalled();
    expect(browser.getRegisteredWorker()).toBeNull();
    expect(browser.requests).toEqual([]);
  });

  it("asks for permission only when the user explicitly enables browser push", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-vapid");
    const browser = stubPushBrowser({ permission: "default" });
    const { registerPushSubscription, useEnsurePushSubscription } =
      await import("./use-ensure-push-subscription");
    renderHook(() => useEnsurePushSubscription());
    expect(browser.requestPermission).not.toHaveBeenCalled();
    await expect(registerPushSubscription()).resolves.toBe("registered");
    expect(browser.requestPermission).toHaveBeenCalledOnce();
  });

  it("keeps the existing worker and skips the API sync when subscription fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-vapid");
    const browser = stubPushBrowser({
      hasRegistration: true,
      subscriptionError: new Error("subscribe failed"),
    });
    const existingWorker = browser.getRegisteredWorker();

    const { useEnsurePushSubscription } = await import("./use-ensure-push-subscription");
    await act(async () => {
      renderHook(() => useEnsurePushSubscription());
    });

    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: "test-vapid",
    });
    expect(browser.register).not.toHaveBeenCalled();
    expect(browser.getRegisteredWorker()).toBe(existingWorker);
    expect(browser.getActiveSubscription()).toBeNull();
    expect(browser.requests).toEqual([]);
  });

  it.each([
    ["iPhone browser", "iPhone", "iPhone", 0, false, undefined, "needsHomeScreen"],
    ["touch-enabled desktop iPad", "Safari", "MacIntel", 2, false, false, "needsHomeScreen"],
    ["Mac with one touch point", "Safari", "MacIntel", 1, false, false, "registered"],
    ["touchscreen desktop", "Firefox", "Linux", 2, false, false, "registered"],
    ["iPhone standalone display mode", "iPhone", "iPhone", 0, true, false, "registered"],
    ["iPhone installed via the home screen", "iPhone", "iPhone", 0, false, true, "registered"],
  ] as const)(
    "checks the installation boundary for %s",
    async (_label, agent, platform, touches, matches, standalone, result) => {
      const browser = stubPushBrowser({ permission: "default" });
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: touches });
      if (standalone !== undefined) {
        Object.defineProperty(navigator, "standalone", { configurable: true, value: standalone });
      }
      const matchMedia = vi.fn(() => ({ matches }));
      vi.stubGlobal("matchMedia", matchMedia);
      const { registerPushSubscription } = await import("./use-ensure-push-subscription");
      await expect(registerPushSubscription()).resolves.toBe(result);
      expect(matchMedia).toHaveBeenCalledWith("(display-mode: standalone)");
      expect(browser.requests).toHaveLength(result === "registered" ? 1 : 0);
      expect(browser.requestPermission).toHaveBeenCalledTimes(result === "registered" ? 1 : 0);
    },
  );

  it.each(["Notification", "PushManager", "serviceWorker", "window"] as const)(
    "reports unsupported when %s is absent",
    async (feature) => {
      const browser = stubPushBrowser({ permission: "default" });
      if (feature === "window") vi.stubGlobal("window", undefined);
      else Reflect.deleteProperty(feature === "serviceWorker" ? navigator : window, feature);
      const { registerPushSubscription } = await import("./use-ensure-push-subscription");
      await expect(registerPushSubscription()).resolves.toBe("unsupported");
      expect(browser.requestPermission).not.toHaveBeenCalled();
      expect(browser.requests).toEqual([]);
    },
  );

  it.each(["denied", "default"] as const)(
    "registers nothing after permission returns %s",
    async (permission) => {
      const browser = stubPushBrowser({ permission: "default" });
      browser.requestPermission.mockResolvedValueOnce(permission);
      const { registerPushSubscription } = await import("./use-ensure-push-subscription");
      await expect(registerPushSubscription()).resolves.toBe("denied");
      expect(browser.getRegistration).not.toHaveBeenCalled();
      expect(browser.requests).toEqual([]);
    },
  );

  it("does not ask for denied permission again", async () => {
    const browser = stubPushBrowser({ permission: "denied" });
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    await expect(registerPushSubscription()).resolves.toBe("denied");
    expect(browser.requestPermission).not.toHaveBeenCalled();
    expect(browser.requests).toEqual([]);
  });

  it("reports a rejected worker registration without sending the subscription", async () => {
    const browser = stubPushBrowser();
    browser.register.mockRejectedValueOnce(new Error("worker unavailable"));
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    await expect(registerPushSubscription()).resolves.toBe("failed");
    expect(browser.requests).toEqual([]);
  });

  it("waits for the ready worker and clears its timeout as soon as the worker activates", async () => {
    vi.useFakeTimers();
    const browser = stubPushBrowser({
      hasRegistration: true,
      active: false,
      existingSubscription: true,
    });
    const ready = Promise.withResolvers<typeof browser.registration>();
    browser.serviceWorker.ready = ready.promise;
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    const result = registerPushSubscription();
    await vi.advanceTimersByTimeAsync(1);
    expect(browser.requests).toEqual([]);
    expect(browser.getSubscription).not.toHaveBeenCalled();
    ready.resolve(browser.registration);
    await expect(result).resolves.toBe("registered");
    expect(browser.requests).toHaveLength(1);
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting for an inactive worker after eight seconds", async () => {
    vi.useFakeTimers();
    const browser = stubPushBrowser({ hasRegistration: true, active: false });
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    const result = registerPushSubscription();
    await vi.advanceTimersByTimeAsync(8000);
    await expect(result).resolves.toBe("failed");
    expect(browser.getSubscription).not.toHaveBeenCalled();
    expect(browser.requests).toEqual([]);
  });

  it.each([0, 1, 2, 3])(
    "stops registration when cancelled at checkpoint %s",
    async (checkpoint) => {
      const browser = stubPushBrowser({ hasRegistration: true, existingSubscription: true });
      let remaining = checkpoint;
      const { registerPushSubscription } = await import("./use-ensure-push-subscription");
      await expect(registerPushSubscription(() => remaining-- === 0)).resolves.toBe(
        checkpoint === 0 ? "denied" : "failed",
      );
      expect(browser.requests).toEqual([]);
    },
  );

  it("cancels the hook's in-flight subscription when the browser view unmounts", async () => {
    const browser = stubPushBrowser({ existingSubscription: true });
    const worker = Promise.withResolvers<typeof browser.registration>();
    browser.getRegistration.mockReturnValueOnce(worker.promise);
    const { useEnsurePushSubscription } = await import("./use-ensure-push-subscription");
    const { unmount } = renderHook(() => useEnsurePushSubscription());
    await waitFor(() => expect(browser.getRegistration).toHaveBeenCalledOnce());
    unmount();
    await act(async () => worker.resolve(browser.registration));
    expect(browser.getSubscription).not.toHaveBeenCalled();
    expect(browser.requests).toEqual([]);
  });

  it.each([
    { keys: subscriptionPayload.keys },
    { endpoint: subscriptionPayload.endpoint },
    { endpoint: subscriptionPayload.endpoint, keys: { p256dh: "", auth: "auth-key" } },
    { endpoint: subscriptionPayload.endpoint, keys: { p256dh: "p256dh-key", auth: "" } },
  ])("rejects incomplete subscription data", async (payload) => {
    const browser = stubPushBrowser({ hasRegistration: true, existingSubscription: true });
    browser.toJSON.mockReturnValueOnce(payload);
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    await expect(registerPushSubscription()).resolves.toBe("failed");
    expect(browser.requests).toEqual([]);
  });

  it("does not report success when the endpoint API rejects the subscription", async () => {
    const browser = stubPushBrowser({ hasRegistration: true, existingSubscription: true });
    browser.fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const { registerPushSubscription } = await import("./use-ensure-push-subscription");
    await expect(registerPushSubscription()).resolves.toBe("failed");
    expect(browser.fetchMock).toHaveBeenCalledOnce();
  });

  it("cleans up notifications even if the server deletion or local unsubscribe fails", async () => {
    const browser = stubPushBrowser({ hasRegistration: true, existingSubscription: true });
    browser.unsubscribe.mockRejectedValueOnce(new Error("unsubscribe failed"));
    browser.fetchMock.mockRejectedValueOnce(new Error("offline"));
    const { unregisterBrowserPush } = await import("./use-ensure-push-subscription");
    await expect(unregisterBrowserPush()).resolves.toBeUndefined();
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
    expect(browser.fetchMock).toHaveBeenCalledWith("/api/push-subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscriptionPayload.endpoint }),
      signal: expect.any(AbortSignal),
    });
  });

  it("cleans up displayed notices without deleting a nonexistent subscription", async () => {
    const browser = stubPushBrowser({ hasRegistration: true });
    const { unregisterBrowserPush } = await import("./use-ensure-push-subscription");
    await expect(unregisterBrowserPush()).resolves.toBeUndefined();
    expect(browser.close).toHaveBeenCalledOnce();
    expect(browser.requests).toEqual([]);
    browser.getNotifications.mockResolvedValueOnce(undefined);
    await expect(unregisterBrowserPush()).resolves.toBeUndefined();
    expect(browser.close).toHaveBeenCalledOnce();
  });

  it("can finish sign-out if no worker is registered or supported", async () => {
    const browser = stubPushBrowser();
    const { unregisterBrowserPush } = await import("./use-ensure-push-subscription");
    await expect(unregisterBrowserPush()).resolves.toBeUndefined();
    Reflect.deleteProperty(navigator, "serviceWorker");
    await expect(unregisterBrowserPush()).resolves.toBeUndefined();
    expect(browser.requests).toEqual([]);
  });
});
