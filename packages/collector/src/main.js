import { homedir } from "node:os";
import { configFrom, InvalidConfig } from "./config.js";
import { createCollector } from "./server.js";

const HOST = "127.0.0.1";

function loadConfig() {
  try {
    return configFrom(process.env, homedir());
  } catch (error) {
    if (!(error instanceof InvalidConfig)) throw error;
    console.error(error.message);
    process.exit(2);
  }
}

const { port, storePath } = loadConfig();
const server = createCollector({ storePath });
server.listen(port, HOST, () => {
  console.log(`tracefleet-health collector on http://${HOST}:${port}, storing calls in ${storePath}`);
});
