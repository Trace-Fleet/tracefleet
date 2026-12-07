import { initSentry, Sentry } from "./index.js";

const result = initSentry();
console.log(JSON.stringify({ sentry: result, sdkVersion: Sentry.SDK_VERSION }));
if (result.enabled) {
  const id = Sentry.captureMessage("tracefleet smoke: Sentry wired");
  await Sentry.flush(5000);
  console.log(JSON.stringify({ sentEventId: id }));
}
