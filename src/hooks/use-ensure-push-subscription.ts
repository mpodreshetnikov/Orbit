"use client";

import { useEffect } from "react";
import type { PushSubscriptionInput } from "@/types";

const VAPID_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  } catch {
    return null;
  }
}

async function sendSubscriptionToApi(input: PushSubscriptionInput): Promise<void> {
  const res = await fetch("/api/push-subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`Push subscribe failed: ${res.status}`);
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

export async function registerPushSubscription(isCancelled = () => false) {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !VAPID_KEY
  )
    return "unsupported";
  try {
    const permission = await ensureNotificationPermission();
    if (isCancelled() || permission !== "granted") return "denied";
    const registration =
      (await navigator.serviceWorker.getRegistration()) ?? (await registerServiceWorker());
    if (!registration || isCancelled()) return "failed";
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: VAPID_KEY,
      }));
    if (isCancelled() || !subscription) return "failed";
    const { endpoint, keys } = subscription.toJSON();
    if (!endpoint || !keys?.p256dh || !keys.auth) return "failed";
    await sendSubscriptionToApi({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
    return "registered";
  } catch {
    return "failed";
  }
}

/** Keeps the current browser's subscription synced when the app mounts. */
export function useEnsurePushSubscription(): void {
  useEffect(() => {
    let cancelled = false;
    void registerPushSubscription(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, []);
}
