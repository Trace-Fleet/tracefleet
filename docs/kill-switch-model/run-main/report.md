# KillSwitch

TLC reached 153 states and 546 steps. The chart draws 18 states and 37 arrows.
The chart does not draw 81 steps that stay in one chart state.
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

## Rules that hold
TypeOK, NoNewHandoffAfterStop, NoDeadlock, StopFinishes
