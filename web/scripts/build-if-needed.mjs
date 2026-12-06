// Used by start.sh / start.bat: builds the web app for production, but only when it has to.
//   node scripts/build-if-needed.mjs <engine-port>           build if needed
//   node scripts/build-if-needed.mjs <engine-port> --check   only report: exit 10 when a build is needed
// A build is needed when there is none yet, when any source file is newer than the last build,
// or when the engine port changed (the engine's address is built into the app).
import { execSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const port = process.argv[2]
if (!port) {
  console.error("usage: node scripts/build-if-needed.mjs <engine-port>")
  process.exit(2)
}
const buildId = path.join(web, ".next", "BUILD_ID")
const stamp = path.join(web, ".next", "nselab-engine-port")
const SOURCES = ["app", "components", "hooks", "lib", "public", "package.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs", "components.json"]

function newest(p) {
  if (!existsSync(p)) return 0
  const s = statSync(p)
  if (!s.isDirectory()) return s.mtimeMs
  return Math.max(0, ...readdirSync(p).map((f) => newest(path.join(p, f))))
}

function reason() {
  if (!existsSync(buildId)) return "no build yet"
  if (!existsSync(stamp) || readFileSync(stamp, "utf8").trim() !== port) return "engine port changed"
  const built = statSync(buildId).mtimeMs
  return SOURCES.some((s) => newest(path.join(web, s)) > built) ? "code changed" : null
}

const why = reason()
if (process.argv.includes("--check")) {
  if (why) console.log(`[nselab] The running web app is out of date (${why}).`)
  process.exit(why ? 10 : 0)
}
if (!why) {
  console.log("[nselab] Web app is up to date.")
  process.exit(0)
}
console.log(`[nselab] Building the web app (${why}); this takes a minute ...`)
try {
  execSync("npx next build", { cwd: web, stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_ENGINE_URL: `http://localhost:${port}` } })
} catch {
  process.exit(1)
}
writeFileSync(stamp, port)
