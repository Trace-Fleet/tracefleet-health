import { homedir } from "node:os";
import { configFrom, InvalidConfig } from "./config.js";
import { createFlightRecorder, watchForFatalErrors, watchForManualTrigger } from "./flight-recorder.js";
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

const { port, storePath, flightDir } = loadConfig();
const recorder = createFlightRecorder({ dir: flightDir });
watchForFatalErrors(process, recorder, (code) => process.exit(code));
watchForManualTrigger(process, recorder);
const server = createCollector({ storePath, recorder });
server.listen(port, HOST, () => {
  console.log(`tracefleet-health collector on http://${HOST}:${port}, storing calls in ${storePath}`);
  console.log(`flight recorder keeps snapshots in ${flightDir}; send SIGUSR2 to freeze one now`);
});
