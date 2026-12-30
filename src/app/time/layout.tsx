"use client";

import React from "react";
import { LanguageSync, TopNav } from "@/components/layout";

export default function TimeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <LanguageSync />
      <TopNav />
      <main className="mx-auto w-full min-w-0 max-w-[1440px] px-4 pb-16 pt-[calc(4.5rem+var(--safe-area-inset-top))] sm:px-6 sm:pt-20 lg:px-8 lg:pt-[5.5rem]">
        {children}
      </main>
    </div>
  );
}
