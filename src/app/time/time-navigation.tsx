"use client";

import React from "react";
import { useTranslations } from "next-intl";
import {
  BarChart3,
  CalendarDays,
  CalendarRange,
  CircleUserRound,
  FolderKanban,
  Layers,
  ListChecks,
  Menu,
  Target,
  Trash2,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

const sections = {
  today: { label: "today.heading", icon: CalendarDays },
  planner: { label: "planner.heading", icon: CalendarRange },
  goals: { label: "goals.heading", icon: Target },
  tasks: { label: "task.heading", icon: ListChecks },
  projects: { label: "projects", icon: FolderKanban },
  reports: { label: "reports.heading", icon: BarChart3 },
  teams: { label: "teams", icon: Layers },
  members: { label: "members", icon: UsersRound },
  trash: { label: "trash.heading", icon: Trash2 },
  profile: { label: "profile", icon: CircleUserRound },
} as const;

export type TimeSection = keyof typeof sections;
const work: TimeSection[] = ["today", "planner", "goals", "tasks", "projects", "reports"];
const settings: TimeSection[] = ["teams", "members", "trash", "profile"];

export function TimeNavigation({
  section,
  available,
  onChange,
  inbox,
  tracking,
}: {
  section: TimeSection;
  available: TimeSection[];
  onChange: (value: string) => void;
  inbox?: React.ReactNode;
  tracking?: React.ReactNode;
}) {
  const t = useTranslations("time");
  const firstGroup = work.filter((entry) => available.includes(entry));
  const current = sections[section];
  const CurrentIcon = current.icon;
  const entries = (group: TimeSection[]) =>
    group.map((key) => {
      const { icon: Icon, label } = sections[key];
      return (
        <TabsTrigger
          key={key}
          value={key}
          className="min-h-9 w-full justify-start gap-2.5 rounded-md px-2.5 text-start text-sm text-muted-foreground hover:bg-muted/70 hover:text-foreground motion-reduce:transition-none data-[state=active]:bg-teal-50 data-[state=active]:font-semibold data-[state=active]:text-teal-900 data-[state=active]:shadow-none dark:data-[state=active]:bg-teal-950/70 dark:data-[state=active]:text-teal-200"
        >
          <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="truncate">{t(label)}</span>
        </TabsTrigger>
      );
    });
  const menuEntries = (group: TimeSection[]) =>
    group.map((key) => {
      const { icon: Icon, label } = sections[key];
      return (
        <DropdownMenuRadioItem
          key={key}
          value={key}
          className="min-h-10 gap-2.5 data-[state=checked]:bg-teal-50 data-[state=checked]:font-semibold data-[state=checked]:text-teal-900 dark:data-[state=checked]:bg-teal-950/70 dark:data-[state=checked]:text-teal-200"
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          {t(label)}
        </DropdownMenuRadioItem>
      );
    });
  return (
    <div className="min-w-0 self-start lg:sticky lg:top-24 lg:border-e lg:pe-3">
      <div className="flex min-w-0 items-center gap-1 border-b pb-2 lg:mb-2 lg:grid lg:border-0 lg:pb-0">
        <div className="min-w-0 flex-1 lg:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="h-10 w-full min-w-0 justify-start gap-2.5 px-2 text-start font-semibold"
                aria-label={t("currentSectionMenu", { section: t(current.label) })}
              >
                <CurrentIcon
                  className="size-4 shrink-0 text-teal-700 dark:text-teal-300"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">{t(current.label)}</span>
                <Menu className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              sideOffset={7}
              collisionPadding={16}
              className="w-[var(--radix-dropdown-menu-trigger-width)] max-w-[calc(100vw-2rem)] motion-reduce:animate-none"
            >
              <DropdownMenuRadioGroup value={section} onValueChange={onChange}>
                {menuEntries(firstGroup)}
                <DropdownMenuSeparator />
                {menuEntries(settings)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {tracking}
        {inbox}
      </div>
      <TabsList
        aria-label={t("sectionMenu")}
        className="hidden h-auto min-w-0 flex-col items-stretch justify-start gap-0.5 rounded-none bg-transparent p-0 lg:flex"
      >
        {entries(firstGroup)}
        <div role="presentation" className="my-2.5 border-t" />
        {entries(settings)}
      </TabsList>
    </div>
  );
}
