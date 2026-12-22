import { spawn } from "node:child_process";
// --isolated: у каждого проекта свой чистый профиль браузера, проекты не мешают друг другу
const child = spawn("npx", ["-y", "@playwright/mcp@latest", "--isolated"], { stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
