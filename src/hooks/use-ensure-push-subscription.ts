"use client";

import { useEffect } from "react";
import type { PushSubscriptionInput } from "@/types";

const VAPID_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

function needsHomeScreenApp() {
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  return ios && !installed;
}

async function sendSubscriptionToApi(input: PushSubscriptionInput): Promise<void> {
  const res = await fetch("/api/push-subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`Push subscribe failed: ${res.status}`);
}

async function waitForActiveWorker(registration: ServiceWorkerRegistration) {
  if (registration.active) return registration;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Ensures notification permission is granted; if not, asks the user.
 * Returns the permission after requesting. Skips (returns current) if already denied.
 */
async function ensureNotificationPermission(): Promise<NotificationPermission> {
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return Notification.requestPermission();
}

export async function registerPushSubscription(isCancelled?: () => boolean) {
  if (typeof window !== "undefined" && needsHomeScreenApp()) return "needsHomeScreen";
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  )
    return "unsupported";
  if (!VAPID_KEY) return "notConfigured";
  try {
    const permission = await ensureNotificationPermission();
    if (isCancelled?.() || permission !== "granted") return "denied";
    const registration =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }));
    if (isCancelled?.()) return "failed";
    const active = await waitForActiveWorker(registration);
    if (!active || isCancelled?.()) return "failed";
    const subscription =
      (await active.pushManager.getSubscription()) ??
      (await active.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: VAPID_KEY,
      }));
    if (isCancelled?.() || !subscription) return "failed";
    const { endpoint, keys } = subscription.toJSON();
    // Stryker disable next-line OptionalChaining: missing keys also reach the failure handler if property access throws.
    if (!endpoint || !keys?.p256dh || !keys.auth) return "failed";
    await sendSubscriptionToApi({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
    return "registered";
  } catch {
    return "failed";
  }
}

export async function unregisterBrowserPush() {
  try {
    // Unsupported browsers and missing registrations both skip all cleanup.
    // Stryker disable next-line OptionalChaining: the outer catch also completes sign-out when serviceWorker is absent.
    const registration = await navigator.serviceWorker?.getRegistration();
    // Stryker disable next-line ConditionalExpression: missing registrations otherwise enter the same no-op catch at pushManager.
    if (!registration) return;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await Promise.allSettled([
        fetch("/api/push-subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
          signal: AbortSignal.timeout(3000),
        }),
        subscription.unsubscribe(),
      ]);
    }
    const displayed = await registration.getNotifications();
    // Stryker disable next-line OptionalChaining: a missing result also ends cleanup via catch.
    displayed?.forEach((notification) => notification.close());
  } catch {
    // Continue signing out if browser push is unavailable.
  }
}

/** Keeps the current browser's subscription synced when the app mounts. */
export function useEnsurePushSubscription(): void {
  useEffect(
    () => {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      let cancelled = false;
      void registerPushSubscription(() => cancelled);
      return () => {
        cancelled = true;
      };
    },
    // Stryker disable next-line ArrayDeclaration: a constant dependency has the same mount and unmount lifetime.
    [],
  );
}
