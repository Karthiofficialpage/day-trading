"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { RunListItem } from "@/lib/api"
import { signedInr } from "@/lib/format"

export function RunPicker({ runs, value, onChange }: { runs: RunListItem[]; value?: string; onChange: (id: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-[420px] max-w-full"><SelectValue placeholder="Choose a run" /></SelectTrigger>
      <SelectContent>
        {runs.map((r) => (
          <SelectItem key={r.id} value={r.id}>
            <span className="truncate">{r.name || r.strategy} · {r.start} → {r.end}</span>
            <span className={`num ml-2 ${r.summary.net >= 0 ? "text-profit" : "text-loss"}`}>{signedInr(r.summary.net, 0)}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
