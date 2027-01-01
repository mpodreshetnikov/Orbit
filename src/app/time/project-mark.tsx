import React from "react";
import { BookOpen, BriefcaseBusiness, Folder, Heart, House, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

const colors = [
  "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
];
const icons = {
  home: House,
  briefcase: BriefcaseBusiness,
  heart: Heart,
  book: BookOpen,
  sparkles: Sparkles,
};

export function ProjectMark({
  project,
  className,
  compact,
}: {
  project: { icon: string | null; color: number };
  className?: string;
  compact?: boolean;
}) {
  const Icon =
    project.icon && Object.hasOwn(icons, project.icon)
      ? icons[project.icon as keyof typeof icons]
      : Folder;
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-lg",
        compact ? "size-6" : "size-10",
        colors[project.color],
        className,
      )}
    >
      <Icon className={compact ? "size-4" : "size-5"} />
    </span>
  );
}
