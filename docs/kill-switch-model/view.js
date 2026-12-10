const write = (v) => (v.write === "inflight" ? ", writing a file" : v.write === "half" ? ", file half-written" : "");

export const title = "noodle-tracefleet kill switch";

export const state = (v) => ({
  Noodle:
    v.noodle === "running" ? "Running" + write(v) + (v.stopReq ? " (stop already asked)" : "")
    : v.noodle === "stopping" ? "Stopping, 90 s clock running" + write(v)
    : v.noodle === "stopped" ? "Stopped cleanly"
    : v.stopReq ? "Force-killed after the stop" + write(v)
    : "Crashed" + write(v),
  Handoff:
    v.handoff === "none" ? "No cloud agent"
    : v.lateHandoff && v.handoff === "cancelled" ? "Cloud agent started after the stop, then cancelled"
    : v.lateHandoff && v.handoff === "active" ? "Cloud agent started after the stop"
    : v.handoff === "cancelled" ? "Cloud agent cancelled"
    : "Cloud agent working",
  Exporter:
    v.accepted === 0 ? "No spans yet"
    : v.flushed === v.accepted ? "All " + v.accepted + " spans sent"
    : v.flushed + " of " + v.accepted + " spans sent",
});

const labels = {
  RyanStops: "you stop the service",
  WriteFinishes: "the file write finishes",
  SigtermHandled: "noodle drains and exits",
  SigkillAtTimeout: "90 s pass and systemd force-kills noodle and its children",
  NoodleCrashes: "noodle crashes",
  RestartOnFailure: "systemd restarts noodle after the failure",
  LoginStartsUnit: "you log in and the unit starts again",
  ExporterAccepts: "noodle records a span",
  ExporterFlushes: "a span is sent to Tempo",
  StartHandoff: "noodle hands work to a cloud agent",
  CancelHandoff: "noodle cancels the cloud agent while stopping",
  Done: "nothing more happens",
};

export const step = (action) => labels[action];
