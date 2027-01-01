"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { unregisterBrowserPush } from "@/hooks/use-ensure-push-subscription";
import { User, LogOut } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/stores/ui-store";
import type { User as SupabaseUser } from "@supabase/supabase-js";

export function UserMenu() {
  const t = useTranslations();
  const router = useRouter();
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(
    () => {
      const supabase = createClient();

      // Get initial user
      supabase.auth.getUser().then(({ data: { user } }) => {
        setUser(user);
        setIsLoading(false);
      });

      // Listen for auth changes
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        setUser(session?.user ?? null);
      });

      return () => subscription.unsubscribe();
    },
    // Stryker disable next-line ArrayDeclaration: both [] and one constant string subscribe only on mount.
    [],
  );

  const setSelectedPersonId = useUIStore((state) => state.setSelectedPersonId);

  const handleSignOut = async () => {
    const supabase = createClient();
    await unregisterBrowserPush();
    await supabase.auth.signOut();
    // Clear selected person so the linked person is auto-selected on next login
    setSelectedPersonId(null);
    router.push("/login");
    router.refresh();
  };

  if (isLoading) {
    return (
      <Button variant="ghost" size="icon" disabled>
        <User className="h-4 w-4" />
        <span className="sr-only">{t("nav.profile")}</span>
      </Button>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <User className="h-4 w-4" />
          <span className="sr-only">{t("nav.profile")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-56">
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium">{user.email}</p>
          <p className="text-xs text-muted-foreground">{t("nav.profile")}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleSignOut}>
          <LogOut className="mr-2 h-4 w-4" />
          {t("nav.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
