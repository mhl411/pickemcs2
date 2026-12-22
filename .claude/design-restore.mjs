import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const skills = join(root, ".claude", "skills");
let lock = {};
try { lock = JSON.parse(readFileSync(join(root, "skills-lock.json"), "utf8")).skills ?? {}; } catch {}

for (const [name, s] of Object.entries(lock)) {
  if (existsSync(join(skills, name, "SKILL.md"))) continue;
  const from = posix.dirname(s.skillPath ?? "");
  const valid = /^[\w.-]+$/.test(name) && /^[\w.-]+\/[\w.-]+$/.test(s.source) && /^[0-9a-f]{40}$/.test(s.commit) && /^[\w./-]+$/.test(from) && !from.includes("..");
  if (!valid) { console.log(`Скилл ${name}: неверная запись в skills-lock.json, пропущен.`); continue; }
  const tmp = mkdtempSync(join(tmpdir(), "skill-"));
  const git = (...a) => spawnSync("git", ["-C", tmp, ...a], { stdio: "ignore", timeout: 150000 }).status === 0;
  const ok = git("init", "-q")
    && git("remote", "add", "origin", `https://github.com/${s.source}`)
    && git("sparse-checkout", "set", from)
    && git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", s.commit)
    && git("checkout", "-q", "FETCH_HEAD");
  if (ok) cpSync(join(tmp, ...from.split("/")), join(skills, name), { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  console.log(ok ? `Скилл ${name} загружен.` : `Скилл ${name} не загрузился: https://github.com/${s.source}. Остальные скиллы работают.`);
}
