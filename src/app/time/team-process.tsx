"use client";

import React, { useRef, useState, useSyncExternalStore } from "react";
import { onlineManager } from "@tanstack/react-query";
import { Settings2, Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TimeProcessError, useTimeProcess, type TimeProcessScope } from "@/hooks/use-time-process";
import {
  useTimeTaskFeatureMutation,
  useTimeTaskFeatures,
  type TaskFeatureAction,
} from "@/hooks/use-time-task-features";
import { TimeTaskError } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskLabelManager } from "./task-labels";
import { TeamProcessSettings } from "./team-process-settings";
import { TeamProcessWorkflow } from "./team-process-workflow";

export function TeamProcessEntry({
  data,
  team,
}: {
  data: TimeWorkspace;
  team: TimeWorkspace["teams"][number];
}) {
  const { me } = data;
  const link = data.links.find((link) => link.team_id === team.id && link.member_id === me.id);
  if (!link || team.archived_at || me.status !== "active" || me.kind !== "human") return null;
  const scope = {
    workspaceId: data.workspace.id,
    teamId: team.id,
    memberId: me.id,
    workspaceRole: me.role,
    teamRole: link.team_role,
  };
  const editable =
    me.role === "owner" ||
    me.role === "admin" ||
    (me.role === "member" && link.team_role === "team_admin");
  return (
    <div className="px-4 pb-3 sm:pl-[4.25rem]">
      <TeamProcessDialog
        key={`${scope.workspaceId}:${scope.teamId}:${scope.memberId}:${scope.workspaceRole}:${scope.teamRole}`}
        scope={scope}
        teamName={team.name}
        editable={editable}
      />
    </div>
  );
}

type ProcessProps = { scope: TimeProcessScope; teamName: string; editable: boolean };

function TeamProcessDialog(props: ProcessProps) {
  const t = useTranslations("time.process");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={t("openForTeam", { team: props.teamName })}>
          <Settings2 aria-hidden />
          {t("entry")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl p-5">
        <DialogHeader className="pr-6">
          <DialogTitle className="break-words">{t("title", { team: props.teamName })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <TeamProcessPanel {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function TeamProcessPanel({ scope, teamName, editable }: ProcessProps) {
  const t = useTranslations("time.process");
  const common = useTranslations("common");
  const task = useTranslations("time.task");
  const { query, mutation } = useTimeProcess(scope, editable);
  const offline = !useSyncExternalStore(
    onlineManager.subscribe,
    () => onlineManager.isOnline(),
    () => true,
  );
  const [managingLabels, setManagingLabels] = useState(false);
  const labelsTrigger = useRef<HTMLButtonElement>(null);

  if (query.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {offline ? task("offline") : common("loading")}
      </p>
    );
  }
  if (query.isError) {
    const forbidden = query.error instanceof TimeProcessError && query.error.code === "42501";
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">
          {t(forbidden ? "accessChanged" : "loadError")}
        </p>
        {!forbidden && (
          <Button
            size="sm"
            variant="outline"
            disabled={offline}
            onClick={() => void query.refetch()}
          >
            {common("retry")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      {!editable && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}
      {offline && (
        <p role="status" className="text-sm text-muted-foreground">
          {task("offline")}
        </p>
      )}
      <Tabs defaultValue="workflow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label={t("sections")}>
            <TabsTrigger value="workflow">{t("workflow")}</TabsTrigger>
            <TabsTrigger value="settings">{t("rules")}</TabsTrigger>
          </TabsList>
          {editable && (
            <Button
              ref={labelsTrigger}
              size="sm"
              variant="outline"
              disabled={offline || mutation.isPending || managingLabels}
              onClick={() => setManagingLabels(true)}
            >
              <Tag aria-hidden />
              {task("manageLabels")}
            </Button>
          )}
        </div>
        <TabsContent value="workflow" forceMount className="mt-4 data-[state=inactive]:hidden">
          <TeamProcessWorkflow
            states={query.data.states}
            editable={editable}
            offline={offline}
            mutation={mutation}
          />
        </TabsContent>
        <TabsContent value="settings" forceMount className="mt-4 data-[state=inactive]:hidden">
          <TeamProcessSettings
            settings={query.data.settings}
            editable={editable}
            offline={offline}
            mutation={mutation}
          />
        </TabsContent>
      </Tabs>
      {managingLabels && editable && (
        <TeamProcessLabels
          scope={scope}
          teamName={teamName}
          offline={offline}
          close={() => {
            setManagingLabels(false);
            requestAnimationFrame(() => labelsTrigger.current?.focus());
          }}
        />
      )}
    </>
  );
}

function TeamProcessLabels({
  scope,
  teamName,
  offline,
  close,
}: Pick<ProcessProps, "scope" | "teamName"> & { offline: boolean; close: () => void }) {
  const task = useTranslations("time.task");
  const common = useTranslations("common");
  const query = useTimeTaskFeatures(scope.workspaceId);
  const mutation = useTimeTaskFeatureMutation(scope.workspaceId);

  if (query.isPending || query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role={query.isError ? "alert" : "status"} className="text-sm text-muted-foreground">
          {query.isError ? task("featureLoadError") : common("loading")}
        </p>
        {query.isError && (
          <Button
            size="sm"
            variant="outline"
            disabled={offline}
            onClick={() => void query.refetch()}
          >
            {common("retry")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={close}>
          {common("cancel")}
        </Button>
      </div>
    );
  }

  return (
    <TaskLabelManager
      labels={query.data.labels}
      scopes={[{ id: scope.teamId, name: teamName }]}
      busy={mutation.isPending}
      offline={offline}
      error={
        mutation.error instanceof TimeTaskError && mutation.error.code === "PT409"
          ? task("featureStale")
          : mutation.isError
            ? task("featureSaveError")
            : null
      }
      close={close}
      save={(action) => saveTeamProcessLabel(mutation.mutateAsync, action)}
    />
  );
}

export async function saveTeamProcessLabel(
  mutate: (action: TaskFeatureAction) => Promise<unknown>,
  action: TaskFeatureAction,
): Promise<boolean> {
  if (!onlineManager.isOnline()) return false;
  try {
    await mutate(action);
    return true;
  } catch {
    return false;
  }
}
