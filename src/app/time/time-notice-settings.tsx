"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { registerPushSubscription } from "@/hooks/use-ensure-push-subscription";
import {
  useTimeNoticeMutation,
  useTimePushDevices,
  type NoticeScope,
  type NoticeSettings,
} from "@/hooks/use-time-notices";
import { TaskDate } from "./task-date";
import { TaskSelect } from "./task-dialog";

const testPushMessage = z.object({
  type: z.literal("timeTestPushReceived"),
  id: z.string(),
});

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

export function TimeNoticeSettings({
  scope,
  initial,
}: {
  scope: NoticeScope;
  initial: NoticeSettings;
}) {
  const t = useTranslations("time.inbox");
  const common = useTranslations("common");
  const mutation = useTimeNoticeMutation(scope.workspaceId);
  const devices = useTimePushDevices(scope.workspaceId);
  const [values, setValues] = useState(initial);
  const [offsets, setOffsets] = useState(initial.reminder_offsets_minutes.map(String));
  const [registering, setRegistering] = useState(false);
  const [pushState, setPushState] =
    useState<Awaited<ReturnType<typeof registerPushSubscription>>>();
  const [success, setSuccess] = useState<"saved" | "testSent" | "testQueued">();
  const [testId, setTestId] = useState<string>();
  const [receivedId, setReceivedId] = useState<string>();

  useEffect(
    () => {
      function receive(event: MessageEvent) {
        const message = testPushMessage.safeParse(event.data);
        if (message.success) setReceivedId(message.data.id);
      }
      const worker = navigator.serviceWorker;
      worker?.addEventListener("message", receive);
      return () => worker?.removeEventListener("message", receive);
    },
    // Stryker disable next-line ArrayDeclaration: a constant dependency list subscribes once per mount.
    [],
  );

  const update = (patch: Partial<NoticeSettings>) => {
    setSuccess(undefined);
    setValues({ ...values, ...patch });
  };

  function sendTest() {
    setSuccess(undefined);
    mutation.mutate(
      { type: "test" },
      {
        onSuccess: (id) => {
          setTestId(id);
          setSuccess(
            initial.push_enabled && initial.categories.system.web_push && devices.data?.length
              ? "testQueued"
              : "testSent",
          );
        },
      },
    );
  }

  async function enableBrowser() {
    setRegistering(true);
    try {
      const result = await registerPushSubscription();
      setPushState(result);
      if (result === "registered") await devices.refetch();
    } finally {
      setRegistering(false);
    }
  }

  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSuccess(undefined);
        const next = {
          ...values,
          reminder_offsets_minutes: [...new Set(offsets.map(Number))].sort((a, b) => b - a),
        };
        mutation.mutate(
          { type: "settings", settings: next },
          {
            onSuccess: () => {
              setSuccess("saved");
              setOffsets(next.reminder_offsets_minutes.map(String));
            },
          },
        );
      }}
    >
      <fieldset className="min-w-0 rounded-xl border p-3">
        <legend className="px-1 text-sm font-semibold">{t("reminders")}</legend>
        <Toggle
          label={t("remindersEnabled")}
          checked={values.reminders_enabled}
          onChange={(checked) => update({ reminders_enabled: checked })}
        />
        {values.reminders_enabled && (
          <div className="grid gap-2 pb-1">
            <p className="text-sm text-muted-foreground">{t("offsetHint")}</p>
            {offsets.map((offset, index) => (
              <label className="flex min-w-0 items-center gap-2 text-sm" key={index}>
                <Input
                  type="number"
                  min="0"
                  max="1440"
                  value={offset}
                  required
                  className="w-24"
                  aria-label={t("offsetLabel", { number: index + 1 })}
                  onChange={(event) =>
                    setOffsets(
                      offsets.map((previous, i) => (i === index ? event.target.value : previous)),
                    )
                  }
                />
                <span className="flex-1">{t("minutesBefore")}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label={t("removeOffset", { number: index + 1 })}
                  onClick={() => setOffsets(offsets.filter((_offset, i) => i !== index))}
                >
                  <X aria-hidden />
                </Button>
              </label>
            ))}
            {offsets.length < 4 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setOffsets([...offsets, "10"])}
              >
                <Plus aria-hidden />
                {t("addOffset")}
              </Button>
            )}
          </div>
        )}
        <Toggle
          label={t("morningDigest")}
          checked={values.morning_digest_enabled}
          onChange={(checked) => update({ morning_digest_enabled: checked })}
        />
        {values.morning_digest_enabled && (
          <label className="grid gap-1 text-sm">
            {t("digestTime")}
            <Input
              type="time"
              required
              value={values.morning_digest_time}
              onChange={(event) => update({ morning_digest_time: event.target.value })}
            />
          </label>
        )}
      </fieldset>
      <fieldset className="grid min-w-0 gap-2 rounded-xl border p-3">
        <legend className="px-1 text-sm font-semibold">{t("delivery")}</legend>
        <Toggle
          label={t("pushEnabled")}
          checked={values.push_enabled}
          onChange={(checked) => update({ push_enabled: checked })}
        />
        <div
          className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 text-sm"
          aria-label={t("delivery")}
        >
          <span /> <span className="text-muted-foreground">{t("inApp")}</span>{" "}
          <span className="text-muted-foreground">{t("webPush")}</span>
          {(["planning", "tracking", "system"] as const).map((category) => (
            <React.Fragment key={category}>
              <span>{t(category)}</span>
              <span>{t("enabled")}</span>
              <label className="grid min-h-11 min-w-11 place-items-center">
                <input
                  aria-label={t("categoryPush", { category: t(category) })}
                  type="checkbox"
                  disabled={!values.push_enabled}
                  checked={values.categories[category].web_push}
                  onChange={(event) =>
                    update({
                      categories: {
                        ...values.categories,
                        [category]: { web_push: event.target.checked },
                      },
                    })
                  }
                />
              </label>
            </React.Fragment>
          ))}
        </div>
        <Toggle
          label={t("lockScreen")}
          checked={values.show_content_on_lock_screen}
          onChange={(checked) => update({ show_content_on_lock_screen: checked })}
        />
        <TaskSelect
          label={t("badge")}
          value={values.badge}
          onChange={(event) => update({ badge: event.target.value as NoticeSettings["badge"] })}
        >
          <option value="important">{t("important")}</option>
          <option value="all">{t("all")}</option>
          <option value="off">{t("badgeOff")}</option>
        </TaskSelect>
      </fieldset>
      <section className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">{t("devices")}</h3>
        {devices.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t("devicesError")}
          </p>
        ) : (
          devices.data &&
          (devices.data.length ? (
            <ul className="divide-y text-sm text-muted-foreground">
              {devices.data.map((device) => (
                <li key={device.id} className="py-1.5">
                  {t("browserSubscription")} · <TaskDate date={device.created_at.slice(0, 10)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("noDevices")}</p>
          ))
        )}
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-10 max-w-full whitespace-normal"
            disabled={registering}
            onClick={() => void enableBrowser()}
          >
            {t("enableBrowser")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-10 max-w-full whitespace-normal"
            disabled={mutation.isPending}
            onClick={sendTest}
          >
            {t("sendTest")}
          </Button>
        </div>
        {pushState && (
          <p role="status" className="text-sm">
            {t(`pushState.${pushState}`)}
          </p>
        )}
      </section>
      {success && (
        <p role="status" className="text-sm">
          {t(success !== "saved" && testId && receivedId === testId ? "testReceived" : success)}
        </p>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t(mutation.variables.type === "test" ? "testError" : "saveError")}
        </p>
      )}
      <Button type="submit" disabled={mutation.isPending} className="justify-self-end">
        {common("save")}
      </Button>
    </form>
  );
}
