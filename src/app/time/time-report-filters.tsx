"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import type { TimeCatalogData } from "@/hooks/use-time-catalog";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskSelect } from "./task-dialog";
import {
  reportGroups,
  reportPresets,
  reportSources,
  type ReportOptions,
  type ReportPeriod,
  type ReportPreset,
} from "./time-report-model";

type Choice = { id: string; name: string };
function Select<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: T;
  choices: Choice[];
  onChange: (value: T) => void;
}) {
  return (
    <TaskSelect label={label} value={value} onChange={(event) => onChange(event.target.value as T)}>
      {choices.map(({ id, name }) => (
        <option value={id} key={id}>
          {name}
        </option>
      ))}
    </TaskSelect>
  );
}

export function TimeReportFilters({
  data,
  catalog,
  period,
  preset,
  options,
  history,
  onPeriod,
  onPreset,
  onOptions,
}: {
  data: TimeWorkspace;
  catalog?: TimeCatalogData;
  period: ReportPeriod;
  preset: ReportPreset;
  options: ReportOptions;
  history: boolean;
  onPeriod: (period: ReportPeriod) => void;
  onPreset: (preset: ReportPreset) => void;
  onOptions: (options: ReportOptions) => void;
}) {
  const t = useTranslations("time.reports");
  const teams = data.teams.filter((team) => !team.archived_at);
  const members = data.members.filter(
    (member) =>
      member.kind === "human" &&
      (options.scope !== "team" ||
        data.links.some((link) => link.team_id === options.team && link.member_id === member.id)),
  );
  const groups = history
    ? reportGroups.filter((group) => group !== "team" && group !== "member")
    : reportGroups;
  const active =
    Number(Boolean(options.direction)) +
    Number(Boolean(options.source)) +
    Number(options.unplanned) +
    Number(options.review) +
    Number(!options.noProject) +
    options.excluded.length;
  const update = (patch: Partial<ReportOptions>) => onOptions({ ...options, ...patch });
  const choices = (set: string, values: readonly string[]) =>
    values.map((id) => ({ id, name: t(`${set}.${id}`) }));
  const any = (label: string, items: Choice[]) => [{ id: "", name: label }, ...items];
  return (
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {!history && (
          <Select
            label={t("period")}
            value={preset}
            onChange={onPreset}
            choices={choices("presets", reportPresets)}
          />
        )}
        <Select
          label={t("scope")}
          value={options.scope}
          choices={choices("scopes", ["me", "team", "workspace"])}
          onChange={(scope) => {
            update({
              scope,
              team:
                scope === "team"
                  ? options.team || data.settings.default_team_id || teams[0]?.id || ""
                  : "",
              member: "",
            });
          }}
        />
        <Select
          label={t("group")}
          value={options.group}
          choices={choices("groups", groups)}
          onChange={(group) => update({ group })}
        />
        <Select
          label={t("sort")}
          value={options.sort}
          choices={choices("sorts", ["desc", "asc", "name"])}
          onChange={(sort) => update({ sort })}
        />
        {!history &&
          preset === "custom" &&
          (["from", "to"] as const).map((field) => (
            <label key={field} className="grid min-w-0 gap-1.5 text-sm font-medium">
              {t(field)}
              <Input
                type="date"
                value={period[field]}
                onChange={(event) => onPeriod({ ...period, [field]: event.target.value })}
              />
            </label>
          ))}
        {options.scope === "team" && (
          <Select
            label={t("team")}
            value={options.team}
            choices={any(t("chooseTeam"), teams)}
            onChange={(team) => update({ team, member: "" })}
          />
        )}
        {options.scope !== "me" && (
          <Select
            label={t("member")}
            value={options.member}
            choices={any(
              t("allMembers"),
              members.map(({ id, display_name }) => ({ id, name: display_name })),
            )}
            onChange={(member) => update({ member })}
          />
        )}
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer font-medium">
          {t("filters")}
          {active > 0 && ` · ${active}`}
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Select
            label={t("source")}
            value={options.source}
            choices={any(t("allSources"), choices("sources", reportSources))}
            onChange={(source) => update({ source })}
          />
          <Select
            label={t("direction")}
            value={options.direction}
            choices={any(
              t("allDirections"),
              (catalog?.directions ?? []).filter((direction) => !direction.deleted_at),
            )}
            onChange={(direction) => update({ direction })}
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {(
            [
              ["unplanned", "unplannedOnly"],
              ["review", "reviewOnly"],
              ["noProject", "includeNoProject"],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={options[field]}
                onChange={(event) => update({ [field]: event.target.checked })}
              />
              {t(label)}
            </label>
          ))}
        </div>
        {catalog?.projects.length ? (
          <fieldset className="mt-3 grid max-h-40 min-w-0 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
            <legend className="px-1 text-xs font-medium">{t("excludeProjects")}</legend>
            {catalog.projects.map((project) => (
              <label key={project.id} className="flex min-w-0 items-center gap-2 break-words">
                <input
                  type="checkbox"
                  checked={options.excluded.includes(project.id)}
                  onChange={(event) =>
                    update({
                      excluded: event.target.checked
                        ? [...options.excluded, project.id]
                        : options.excluded.filter((id) => id !== project.id),
                    })
                  }
                />
                {project.name}
              </label>
            ))}
          </fieldset>
        ) : null}
      </details>
    </div>
  );
}
