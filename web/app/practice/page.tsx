"use client"

import * as React from "react"

import { TerminalView } from "@/components/terminal/terminal-view"

export default function Page() {
  return (
    <React.Suspense>
      <TerminalView practice />
    </React.Suspense>
  )
}
