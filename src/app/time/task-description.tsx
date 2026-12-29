"use client";

import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export type TaskDescriptionDraft = {
  revision: number;
  description: string;
  value: string;
  owner: symbol;
  paused: boolean;
};

const markdownPlugins = [remarkGfm];
const hiddenElements = ["img", "input"];

export function TaskDescription({ value }: { value: string }) {
  return (
    <div className="min-w-0 overflow-x-auto break-words text-sm [&_a]:text-primary [&_a]:underline [&_h1]:text-lg [&_h2]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_pre]:overflow-x-auto [&_ul]:list-disc [&_ul]:pl-5">
      <Markdown
        skipHtml
        remarkPlugins={markdownPlugins}
        disallowedElements={hiddenElements}
        components={{
          a: ({ href, children }) =>
            href ? <a href={href}>{children}</a> : <span>{children}</span>,
        }}
      >
        {value}
      </Markdown>
    </div>
  );
}
