import { pino, type DestinationStream, type Logger } from "pino";
import { activeTraceIds } from "./telemetry.js";

/** The server's logger; `destination` (tests) instead of standard output. */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino({
    level,
    base: { service: "m-ai-a" },
    // Correlate logs with traces when tracing is on.
    mixin: () => activeTraceIds(),
    redact: {
      // Cookies carry the console's session (CONSOLE_PREVIEW) and the sign-in state: never written, wherever headers are logged.
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "headers.cookie",
        'headers["set-cookie"]',
        "*.headers.cookie",
        '*.headers["set-cookie"]',
        "*.cookie",
        '*["set-cookie"]',
        "*.token",
        "*.userToken",
        "*.apiKey",
        "*.identitySecret",
      ],
      censor: "[redacted]",
    },
  }, destination);
}

export type { Logger };
