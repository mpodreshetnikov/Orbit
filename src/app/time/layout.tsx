"use client";

import React from "react";
import { LanguageSync, TopNav } from "@/components/layout";

export default function TimeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <LanguageSync />
      <TopNav />
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-[calc(5rem+var(--safe-area-inset-top))] sm:px-6 sm:pt-24">
        {children}
      </main>
    </div>
  );
}
