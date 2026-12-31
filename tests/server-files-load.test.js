import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { promisify } from "node:util";
import { expect, it } from "vitest";

// Plain Node, no mocks: the way Vercel loads them. A wrong import only shows up here, because the other
// tests replace outside libraries with stand-ins.
it("every server file loads in plain Node", async () => {
  const files = readdirSync("api", { recursive: true }).filter((f) => f.endsWith(".js") && !f.includes(".test."));
  expect(files).toContain("paper.js");
  const code = `for (const f of ${JSON.stringify(files)}) await import(new URL("api/" + f, "file://${process.cwd()}/"));
    const push = await import("web-push");
    if (typeof push.sendNotification !== "function" || !push.generateVAPIDKeys().publicKey) throw new Error("web-push changed shape");
    process.exit(0);`;
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { cwd: process.cwd() });
}, 30_000);
