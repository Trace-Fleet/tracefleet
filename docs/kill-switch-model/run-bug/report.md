# KillSwitch

TLC reached 315 states and 1188 steps. The chart draws 21 states and 43 arrows.
The chart does not draw 135 steps that stay in one chart state.
The step you log in and the unit starts again changes Noodle and Exporter at the same time.
The step systemd restarts noodle after the failure changes Noodle and Exporter at the same time.

## NoHalfWriteAfterStop breaks
The shortest path has 2 steps:
0. Noodle Running, writing a file, Handoff No cloud agent, Exporter No spans yet
1. you stop the service: Noodle Stopping, 90 s clock running, writing a file, Handoff No cloud agent, Exporter No spans yet
2. 90 s pass and systemd force-kills noodle and its children: Noodle Force-killed after the stop, file half-written, Handoff No cloud agent, Exporter No spans yet

## NoAcceptedSpanLost breaks
The shortest path has 3 steps:
0. Noodle Running, Handoff No cloud agent, Exporter No spans yet
1. noodle records a span: Noodle Running, Handoff No cloud agent, Exporter 0 of 1 spans sent
2. you stop the service: Noodle Stopping, 90 s clock running, Handoff No cloud agent, Exporter 0 of 1 spans sent
3. 90 s pass and systemd force-kills noodle and its children: Noodle Force-killed after the stop, Handoff No cloud agent, Exporter 0 of 1 spans sent

## HandoffNotOrphaned breaks
The shortest path has 3 steps:
0. Noodle Running, Handoff No cloud agent, Exporter No spans yet
1. noodle hands work to a cloud agent: Noodle Running, Handoff Cloud agent working, Exporter No spans yet
2. you stop the service: Noodle Stopping, 90 s clock running, Handoff Cloud agent working, Exporter No spans yet
3. noodle drains and exits: Noodle Stopped cleanly, Handoff Cloud agent working, Exporter No spans yet

## NoNewHandoffAfterStop breaks
The shortest path has 4 steps:
0. Noodle Running, Handoff No cloud agent, Exporter No spans yet
1. you stop the service: Noodle Stopping, 90 s clock running, Handoff No cloud agent, Exporter No spans yet
2. 90 s pass and systemd force-kills noodle and its children: Noodle Force-killed after the stop, Handoff No cloud agent, Exporter No spans yet
3. systemd restarts noodle after the failure: Noodle Running (stop already asked), Handoff No cloud agent, Exporter No spans yet
4. noodle hands work to a cloud agent: Noodle Running (stop already asked), Handoff Cloud agent started after the stop, Exporter No spans yet

## StopFinishes breaks
TLC's counterexample is in tlc-StopFinishes.out. It has 9 steps:
0. Noodle Running, Handoff No cloud agent, Exporter No spans yet
1. noodle hands work to a cloud agent: Noodle Running, Handoff Cloud agent working, Exporter No spans yet
2. you stop the service: Noodle Stopping, 90 s clock running, Handoff Cloud agent working, Exporter No spans yet
3. noodle cancels the cloud agent while stopping: Noodle Stopping, 90 s clock running, Handoff Cloud agent cancelled, Exporter No spans yet
4. 90 s pass and systemd force-kills noodle and its children: Noodle Force-killed after the stop, Handoff Cloud agent cancelled, Exporter No spans yet
5. systemd restarts noodle after the failure: Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter No spans yet
6. noodle records a span: Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter 0 of 1 spans sent
7. a span is sent to Tempo: Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter All 1 spans sent
8. noodle records a span: Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter 1 of 2 spans sent
9. a span is sent to Tempo: Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter All 2 spans sent
The run stops in "Noodle Running (stop already asked), Handoff Cloud agent cancelled, Exporter All 2 spans sent" forever.

## Rules that hold
TypeOK, NoDeadlock
