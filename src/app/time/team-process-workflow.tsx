import React, { useState, type FormEvent } from "react";
import { Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  TimeProcessError,
  type TimeProcessMutation,
  type TimeWorkflowState,
} from "@/hooks/use-time-process";
import { TaskSelect } from "./task-dialog";
import { ProcessSaveFeedback } from "./team-process-feedback";

const workflowTypes = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
] as const;
type WorkflowType = (typeof workflowTypes)[number];

export function TeamProcessWorkflow({
  states,
  editable,
  offline,
  mutation,
}: {
  states: TimeWorkflowState[];
  editable: boolean;
  offline: boolean;
  mutation: TimeProcessMutation;
}) {
  const t = useTranslations("time.process");
  const [editor, setEditor] = useState<TimeWorkflowState | "new">();
  const current = editor === "new" ? undefined : editor;

  function open(state: TimeWorkflowState | "new") {
    if (mutation.variables?.type === "workflow") mutation.reset();
    setEditor(state);
  }

  function reload() {
    setEditor(current && states.find((state) => state.id === current.id));
    mutation.reset();
  }

  return (
    <div className="space-y-4">
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ProcessSaveFeedback section="workflow" mutation={mutation} reload={reload} />
          {!editor && (
            <Button
              className="ml-auto"
              size="sm"
              onClick={() => open("new")}
              disabled={offline || mutation.isPending}
            >
              <Plus aria-hidden />
              {t("addState")}
            </Button>
          )}
        </div>
      )}
      {editable && editor && (
        <WorkflowStateForm
          key={current ? `${current.id}:${current.revision}` : "new"}
          current={current}
          states={states}
          mutation={mutation}
          offline={offline}
          cancel={() => {
            setEditor(undefined);
            mutation.reset();
          }}
          saved={() => setEditor(undefined)}
        />
      )}
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {workflowTypes.map((type) => {
          const group = states.filter((state) => state.type === type);
          return (
            <section
              key={type}
              aria-label={t(`stateTypes.${type}`)}
              className="min-w-0 overflow-hidden rounded-lg border"
            >
              <h3 className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">
                {t(`stateTypes.${type}`)}
              </h3>
              {group.length ? (
                <ul className="divide-y">
                  {group.map((state) => (
                    <li key={state.id} className="flex min-h-11 items-center gap-2 px-3 py-1.5">
                      <span
                        className="size-2.5 shrink-0 rounded-full border border-foreground/10"
                        style={{ backgroundColor: state.color }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 break-words text-sm">
                        {state.name}
                        {(state.is_type_default || state.is_duplicate_state) && (
                          <span className="block text-xs text-muted-foreground">
                            {t(state.is_type_default ? "defaultState" : "duplicateState")}
                          </span>
                        )}
                      </span>
                      {editable && (
                        <Button
                          className="size-9 shrink-0"
                          size="icon"
                          variant="ghost"
                          aria-label={t("editState", { name: state.name })}
                          disabled={offline || mutation.isPending || Boolean(editor)}
                          onClick={() => open(state)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-3 py-3 text-xs text-muted-foreground">{t("emptyStates")}</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function WorkflowStateForm({
  current,
  states,
  mutation,
  offline,
  cancel,
  saved,
}: {
  current?: TimeWorkflowState;
  states: TimeWorkflowState[];
  mutation: TimeProcessMutation;
  offline: boolean;
  cancel: () => void;
  saved: () => void;
}) {
  const t = useTranslations("time.process");
  const common = useTranslations("common");
  const time = useTranslations("time");
  const [newType, setNewType] = useState<WorkflowType>("unstarted");
  const [makeDefault, setMakeDefault] = useState(false);
  const type = current?.type ?? newType;
  const siblings = states.filter((state) => state.type === type);
  const typeDefault = siblings.find((state) => state.is_type_default);
  const automaticDefault = !typeDefault || Boolean(current?.is_type_default);
  const nextPosition = Math.min(2147483647, (siblings.at(-1)?.position ?? -1) + 1);
  const stale =
    mutation.variables?.type === "workflow" &&
    mutation.error instanceof TimeProcessError &&
    mutation.error.code === "PT409";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline || stale || mutation.isPending) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    if (!name) return;
    try {
      await mutation.mutateAsync({
        type: "workflow",
        existing: current && { id: current.id, revision: current.revision },
        state: {
          type,
          name,
          color: String(form.get("color")),
          position: Number(form.get("position")),
          is_type_default: !current?.is_duplicate_state && (automaticDefault || makeDefault),
        },
      });
      saved();
    } catch {
      // Keep the editor open for correction or for loading the current version.
    }
  }

  return (
    <form
      className="space-y-3 rounded-lg border bg-muted/20 p-3"
      onSubmit={(event) => void submit(event)}
    >
      <h3 className="break-words text-sm font-medium">
        {current ? t("editState", { name: current.name }) : t("addState")}
      </h3>
      <fieldset disabled={mutation.isPending} className="grid gap-3 sm:grid-cols-2">
        <Label className="grid gap-1.5">
          {t("stateName")}
          <Input
            name="name"
            defaultValue={current?.name}
            required
            pattern={String.raw`.*\S.*`}
            autoFocus
          />
        </Label>
        <TaskSelect
          label={t("stateType")}
          value={type}
          disabled={Boolean(current)}
          onChange={(event) => {
            setNewType(event.target.value as WorkflowType);
            setMakeDefault(false);
          }}
        >
          {workflowTypes.map((option) => (
            <option key={option} value={option}>
              {t(`stateTypes.${option}`)}
            </option>
          ))}
        </TaskSelect>
        <Label className="grid gap-1.5">
          {t("stateColor")}
          <Input name="color" type="color" defaultValue={current?.color ?? "#0d9488"} />
        </Label>
        <Label className="grid gap-1.5">
          {t("statePosition")}
          <Input
            key={type}
            name="position"
            type="number"
            required
            min={0}
            max={2147483647}
            defaultValue={current?.position ?? nextPosition}
          />
        </Label>
        <Label className="flex min-h-8 items-center gap-2 sm:col-span-2">
          <input
            type="checkbox"
            role="switch"
            className="size-4 accent-teal-700"
            checked={!current?.is_duplicate_state && (automaticDefault || makeDefault)}
            disabled={Boolean(current?.is_duplicate_state) || automaticDefault}
            onChange={(event) => setMakeDefault(event.target.checked)}
          />
          {t("makeDefault")}
        </Label>
      </fieldset>
      {current?.is_type_default && (
        <p className="text-xs text-muted-foreground">{t("changeDefault")}</p>
      )}
      {makeDefault && typeDefault && (
        <p className="break-words text-xs text-muted-foreground">
          {t("replaceDefault", { name: typeDefault.name })}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={cancel}>
          {common("cancel")}
        </Button>
        <Button disabled={offline || stale || mutation.isPending}>
          {mutation.isPending ? time("saving") : common("save")}
        </Button>
      </div>
    </form>
  );
}
