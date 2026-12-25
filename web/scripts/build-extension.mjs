// Used by start.sh / start.bat: builds the TradingView extension (tv-extension/) into tv-extension/dist,
// the folder you load once in chrome://extensions ("Load unpacked"). It bundles the web app's own chart
// study code (components/charts/*), so TradingView shows exactly what the Strategy Lab chart draws.
// build.json changes only when the output changed; the loaded extension watches it and reloads itself.
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { build } from "esbuild"

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const ext = path.join(web, "..", "tv-extension")
const dist = path.join(ext, "dist")
mkdirSync(dist, { recursive: true })

try {
  await build({
    entryPoints: ["overlay", "bridge", "popup", "background", "paper", "footprint", "day"].map((n) => path.join(ext, "src", `${n}.ts`)),
    outdir: dist,
    bundle: true,
    format: "iife",
    target: "chrome120",
    tsconfig: path.join(web, "tsconfig.json"),   // the "@/..." imports resolve into web/
    legalComments: "none",
    logLevel: "warning",
  })
} catch {
  process.exit(1)
}
cpSync(path.join(ext, "static"), dist, { recursive: true })

const hash = createHash("sha256")
for (const f of readdirSync(dist).sort()) if (f !== "build.json") hash.update(f).update(readFileSync(path.join(dist, f)))
const id = hash.digest("hex").slice(0, 16)
const stampFile = path.join(dist, "build.json")
const old = existsSync(stampFile) ? JSON.parse(readFileSync(stampFile, "utf8")).id : null
if (old !== id) writeFileSync(stampFile, JSON.stringify({ id, built: new Date().toISOString() }) + "\n")
console.log(`[nselab] TradingView extension ${old === id ? "is up to date" : "built"}: ${dist}`)
