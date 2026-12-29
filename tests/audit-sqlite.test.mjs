import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.MAKUOPS_SQLITE_PATH = join(mkdtempSync(join(tmpdir(), "makuops-")), "test.sqlite");
delete process.env.DATABASE_URL;
const audit = await import("../lib/audit.ts");

await audit.recordBotHeartbeat({ connected: true, latencyMs: 42, guildCount: 38, version: "test" });
await audit.recordBotCommandMetrics(["ping"], [{
  name: "ping", invocations: 6, successes: 2, failures: 4,
  totalDurationMs: 600, maxDurationMs: 300,
  durationBuckets: [0,0,0,0,6,0,0,0,0,0], errorTypes: { Timeout: 4 },
}]);
await audit.recordOperation({
  actorDiscordId: "1", projectId: "p", environmentId: "e", serviceId: "s",
  serviceName: "svc", action: "restart", targetId: null, summary: "ok", success: true,
});

const status = await audit.getBotMonitorStatus();
assert.equal(status.status, "online");
assert.equal(status.guildCount, 38);
assert.ok(status.incidents.some((i) => i.type === "command_failure:ping"));

const commands = await audit.getBotCommandMonitorDetails(1);
assert.equal(commands.totalCommands, 1);
assert.equal(commands.invocations, 6);
assert.equal(commands.commands[0].errorTypes.Timeout, 4);

const details = await audit.getBotMonitorDetails(7);
assert.equal(details.sampleCount, 1);
assert.equal(details.daily.length, 7);

const history = await audit.getOperationHistory("p");
assert.equal(history.length, 1);
assert.equal(history[0].success, true);
console.log("audit-sqlite tests passed");
