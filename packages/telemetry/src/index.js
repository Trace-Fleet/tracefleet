import * as Sentry from "@sentry/node";

/**
 * Initialise Sentry from the environment. The DSN is never hard-coded:
 * with SENTRY_DSN unset, Sentry stays disabled and this returns { enabled: false }.
 */
export function initSentry({ env = process.env, release } = {}) {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) {
    return { enabled: false, reason: "SENTRY_DSN not set" };
  }
  Sentry.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT || "development",
    release: release ?? env.SENTRY_RELEASE,
    tracesSampleRate: Number(env.SENTRY_TRACES_SAMPLE_RATE ?? 1.0),
    sendDefaultPii: false,
  });
  return { enabled: true };
}

export { Sentry };
