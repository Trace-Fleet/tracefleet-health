import { homedir } from "node:os";
import { join } from "node:path";
import { createCollector } from "./server.js";

const HOST = "127.0.0.1";
const port = Number(process.env.TRACEFLEET_HEALTH_PORT ?? 4318);
const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
const storePath = process.env.TRACEFLEET_HEALTH_STORE || join(stateHome, "tracefleet-health", "calls.jsonl");

const server = createCollector({ storePath });
server.listen(port, HOST, () => {
  const { port: boundPort } = server.address();
  console.log(`tracefleet-health collector on http://${HOST}:${boundPort}, storing calls in ${storePath}`);
});
