import React, { useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  TimeProcessError,
  type TimeProcessMutation,
  type TimeTeamSettings,
} from "@/hooks/use-time-process";
import { TaskSelect } from "./task-dialog";
import { ProcessSaveFeedback } from "./team-process-feedback";

const estimateUnits = ["minutes", "points_linear", "points_fibonacci", "points_tshirt"] as const;
const closePolicies = ["ask", "cascade", "none"] as const;
const toggles = ["auto_complete_parent", "auto_start_on_timer", "triage_enabled"] as const;
type Fields = Omit<TimeTeamSettings, "revision">;

export function TeamProcessSettings({
  settings,
  editable,
  offline,
  mutation,
}: {
  settings: TimeTeamSettings;
  editable: boolean;
  offline: boolean;
  mutation: TimeProcessMutation;
}) {
  const t = useTranslations("time.process");
  const common = useTranslations("common");
  const time = useTranslations("time");
  const [draft, setDraft] = useState<{ base: TimeTeamSettings; patch: Partial<Fields> }>();
  const base = draft?.base ?? settings;
  const values = { ...base, ...draft?.patch };
  const error = mutation.variables?.type === "settings" ? mutation.error : null;
  const stale = error instanceof TimeProcessError && error.code === "PT409";

  function change<K extends keyof Fields>(key: K, value: Fields[K]) {
    const patch: Partial<Fields> = { ...draft?.patch, [key]: value };
    if (value === base[key]) delete patch[key];
    setDraft(Object.keys(patch).length ? { base, patch } : undefined);
    if (mutation.variables?.type === "settings" && !stale) mutation.reset();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || offline || stale || mutation.isPending || !draft) return;
    try {
      await mutation.mutateAsync({ type: "settings", revision: base.revision, patch: draft.patch });
      setDraft(undefined);
    } catch {
      // Keep the draft visible with the server's validation or conflict message.
    }
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={!editable || mutation.isPending} className="space-y-5">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <TaskSelect
              label={t("estimateUnit")}
              value={values.estimate_unit}
              onChange={(event) => change("estimate_unit", event.target.value)}
            >
              {estimateUnits.map((unit) => (
                <option key={unit} value={unit}>
                  {t(`units.${unit}`)}
                </option>
              ))}
            </TaskSelect>
            {!error && values.estimate_unit !== base.estimate_unit && (
              <p className="text-xs text-muted-foreground">{t("estimateWarning")}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label className="grid gap-1.5">
              {t("subtaskDepth")}
              <Input
                type="number"
                required
                min={1}
                max={8}
                value={values.subtask_max_depth || ""}
                onChange={(event) => change("subtask_max_depth", Number(event.target.value))}
              />
            </Label>
            {!error &&
              values.subtask_max_depth > 0 &&
              values.subtask_max_depth < base.subtask_max_depth && (
                <p className="text-xs text-muted-foreground">{t("depthWarning")}</p>
              )}
          </div>
          <TaskSelect
            label={t("closePolicy")}
            value={values.subtask_close_policy}
            onChange={(event) => change("subtask_close_policy", event.target.value)}
          >
            {closePolicies.map((policy) => (
              <option key={policy} value={policy}>
                {t(`policies.${policy}`)}
              </option>
            ))}
          </TaskSelect>
          <div>
            <Label className="grid gap-1.5">
              {t("archiveDays")}
              <Input
                type="number"
                min={1}
                max={2147483647}
                value={values.auto_archive_after_days ?? ""}
                onChange={(event) =>
                  change(
                    "auto_archive_after_days",
                    event.target.value ? event.target.valueAsNumber : null,
                  )
                }
              />
            </Label>
            <p className="mt-2 text-xs text-muted-foreground">{t("archiveDaysHelp")}</p>
          </div>
        </div>
        <div className="divide-y rounded-lg border">
          {toggles.map((key) => (
            <RuleSwitch
              key={key}
              label={t(`switches.${key}`)}
              checked={values[key]}
              change={(checked) => change(key, checked)}
            >
              {t(`switchHelp.${key}`)}
            </RuleSwitch>
          ))}
        </div>
      </fieldset>
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ProcessSaveFeedback
            section="settings"
            mutation={mutation}
            reload={() => {
              setDraft(undefined);
              mutation.reset();
            }}
          />
          <Button className="ml-auto" disabled={!draft || offline || stale || mutation.isPending}>
            {mutation.isPending ? time("saving") : common("save")}
          </Button>
        </div>
      )}
    </form>
  );
}

function RuleSwitch({
  label,
  checked,
  change,
  children,
}: {
  label: string;
  checked: boolean;
  change: (checked: boolean) => void;
  children: ReactNode;
}) {
  const helpId = useId();
  return (
    <Label className="grid min-h-12 cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-3 py-2.5">
      <input
        aria-label={label}
        aria-describedby={helpId}
        type="checkbox"
        role="switch"
        className="size-4 accent-teal-700"
        checked={checked}
        onChange={(event) => change(event.target.checked)}
      />
      <span>{label}</span>
      <span id={helpId} className="col-start-2 text-xs font-normal text-muted-foreground">
        {children}
      </span>
    </Label>
  );
}
