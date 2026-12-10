---- MODULE KillSwitch ----
EXTENDS Naturals

CONSTANTS MaxSpans, PlantBug

VARIABLES noodle, stopReq, write, handoff, accepted, flushed, lateHandoff

vars == <<noodle, stopReq, write, handoff, accepted, flushed, lateHandoff>>

Down == {"stopped", "failed"}

TypeOK ==
  /\ noodle \in {"running", "stopping", "stopped", "failed"}
  /\ stopReq \in BOOLEAN
  /\ write \in {"idle", "inflight", "half"}
  /\ handoff \in {"none", "active", "cancelled"}
  /\ accepted \in 0..MaxSpans
  /\ flushed \in 0..MaxSpans
  /\ flushed <= accepted
  /\ lateHandoff \in BOOLEAN

Init ==
  /\ noodle = "running"
  /\ stopReq = FALSE
  /\ write \in {"idle", "inflight"}
  /\ handoff = "none"
  /\ accepted = 0
  /\ flushed = 0
  /\ lateHandoff = FALSE

RyanStops ==
  /\ noodle = "running"
  /\ noodle' = "stopping"
  /\ stopReq' = TRUE
  /\ UNCHANGED <<write, handoff, accepted, flushed, lateHandoff>>

WriteFinishes ==
  /\ write = "inflight"
  /\ noodle \in {"running", "stopping"}
  /\ write' = "idle"
  /\ UNCHANGED <<noodle, stopReq, handoff, accepted, flushed, lateHandoff>>

SigtermHandled ==
  /\ noodle = "stopping"
  /\ write /= "inflight"
  /\ flushed = accepted
  /\ noodle' = "stopped"
  /\ UNCHANGED <<stopReq, write, handoff, accepted, flushed, lateHandoff>>

SigkillAtTimeout ==
  /\ noodle = "stopping"
  /\ noodle' = "failed"
  /\ write' = IF write = "inflight" THEN "half" ELSE write
  /\ UNCHANGED <<stopReq, handoff, accepted, flushed, lateHandoff>>

NoodleCrashes ==
  /\ noodle = "running"
  /\ ~stopReq
  /\ noodle' = "failed"
  /\ write' = IF write = "inflight" THEN "half" ELSE write
  /\ UNCHANGED <<stopReq, handoff, accepted, flushed, lateHandoff>>

RestartOnFailure ==
  /\ noodle = "failed"
  /\ PlantBug \/ ~stopReq
  /\ noodle' = "running"
  /\ write' \in {"idle", "inflight"}
  /\ accepted' = 0
  /\ flushed' = 0
  /\ UNCHANGED <<stopReq, handoff, lateHandoff>>

LoginStartsUnit ==
  /\ noodle \in Down
  /\ noodle' = "running"
  /\ stopReq' = FALSE
  /\ write' \in {"idle", "inflight"}
  /\ accepted' = 0
  /\ flushed' = 0
  /\ UNCHANGED <<handoff, lateHandoff>>

ExporterAccepts ==
  /\ noodle = "running"
  /\ accepted < MaxSpans
  /\ accepted' = accepted + 1
  /\ UNCHANGED <<noodle, stopReq, write, handoff, flushed, lateHandoff>>

ExporterFlushes ==
  /\ noodle \in {"running", "stopping"}
  /\ flushed < accepted
  /\ flushed' = flushed + 1
  /\ UNCHANGED <<noodle, stopReq, write, handoff, accepted, lateHandoff>>

StartHandoff ==
  /\ noodle = "running"
  /\ handoff = "none"
  /\ handoff' = "active"
  /\ lateHandoff' = (lateHandoff \/ stopReq)
  /\ UNCHANGED <<noodle, stopReq, write, accepted, flushed>>

CancelHandoff ==
  /\ noodle = "stopping"
  /\ handoff = "active"
  /\ handoff' = "cancelled"
  /\ UNCHANGED <<noodle, stopReq, write, accepted, flushed, lateHandoff>>

Done ==
  /\ noodle \in Down
  /\ UNCHANGED vars

Next ==
  \/ RyanStops
  \/ WriteFinishes
  \/ SigtermHandled
  \/ SigkillAtTimeout
  \/ NoodleCrashes
  \/ RestartOnFailure
  \/ LoginStartsUnit
  \/ ExporterAccepts
  \/ ExporterFlushes
  \/ StartHandoff
  \/ CancelHandoff
  \/ Done

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(WriteFinishes)
  /\ WF_vars(ExporterFlushes)
  /\ WF_vars(SigtermHandled)
  /\ WF_vars(SigkillAtTimeout)

StopDone == stopReq /\ noodle \in Down

NoAcceptedSpanLost == StopDone => flushed = accepted

NoNewHandoffAfterStop == ~lateHandoff

NoHalfWriteAfterStop == StopDone => write /= "half"

HandoffNotOrphaned == StopDone => handoff /= "active"

StopFinishes == stopReq ~> (noodle \in Down)
====
