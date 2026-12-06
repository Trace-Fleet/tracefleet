# Tracefleet — Full Project Handoff
Owner: Tracefleet Lead · Human: Ryan Knox · Received 2026-12-06 9:50 AM ET (t10u)
Status: Clean-slate start (Omarchy fresh install in progress)
Source of truth: This document + Git

## Goal
Build an OpenTelemetry-based decision-replay observability layer for multi-agent fleets running on the Lauren Tan / pstack stack (Omarchy + potetos-for-everyone).
PoC target: a 90-second nested trace replay (chief-of-staff → worker) submitted to Grok for Builders.

## Standing Rules
- Git is the only source of truth. No Neon, Mem0, external memory stores, or old-project connectors.
- Verification-first. Nothing ships without evidence.
- Every correction becomes an automated regression test before the PR closes.
  1. Catch it: a test that fails on the broken behavior.
  2. Fix the cause.
  3. Commit that test with the fix. It passes after and fails before.
  Example: `563697e` (`fix(alias-sync): exit 2 when the live file cannot be read`) adds the missing `--live` case to `apps/alias-sync/test/cli.test.js`. A doc-only or untestable fix uses the `no-regression-test` label instead of a test file.
- Ban comments in code. Agents treat a comment as permission to ship a workaround instead of fixing the cause (Lauren Tan, "All Code Is Slop (Except Mine)", AI Engineer CODE, Nov 11). Encode the constraint as a lint whose error names the fix, a test, a type, or a clearer name.
- Delete a bad pattern. The repo is the agent's largest input, so an old workaround teaches the next agent to repeat it (same talk). Remove it. Never comment it out.
- Hard isolation from any personal lane.
- Only act on Ryan's explicit yes in chat.
- Follow Tan's method: marketplace installs first, then skills, then bots defined by reverse-interview (Dr Eggbot pattern).
- When creating or recommending bots: pull Lauren Tan's stack (pstack + potetos-for-everyone) and any of her published marketplace bots first. For anything missing, use the Dr Eggbot reverse-interview flow. Do not hand-write personas.

## Circle Back
- Lauren Tan's Dune framework. Parked as a post-Builders item: an architecture rewrite that organizes code around features and typed interfaces, run as a week-three experiment only after the replay layer is proven. Status: not started. Do not start it.

## Browser policy for noodle

`ops/bin/xdg-open` records one marker per origin under `${XDG_RUNTIME_DIR:-/tmp}/tracefleet-browser`, guarded by `flock` on that directory. The origin is `scheme://host:port`: scheme and host are lowercased, userinfo, path, query, and fragment are dropped, and a missing port is 80 for http or 443 for https. The marker file's name is that origin with `/` written as `%2F`, and the file contains the origin. `TRACEFLEET_BROWSER_STATE_DIR` overrides the directory. The first open of an origin execs the real `xdg-open` (the first `xdg-open` on `PATH` other than this script, otherwise `/usr/bin/xdg-open`) with the original arguments and no added flags. On il00k that program is `omarchy-launch-browser`, which hands the URL to the already-running Google Chrome (default profile, `~/.config/google-chrome`) as a tab in the existing window. A later open of the same origin prints `origin already open in a tab, not opening another` to stderr and exits 0. A different origin opens one new tab. Non-http(s) arguments pass through unchanged on every call.

Limits:

- Without Chrome remote debugging, a repeat open of the same site only prevents a duplicate tab. It can't navigate the existing tab to a different page.
- Closing the tab does not clear the marker. The stand-in will not open that origin again until you delete the marker file, or until the state directory is removed (logout when it is under `XDG_RUNTIME_DIR`, reboot when it fell back to `/tmp`).
- The marker is written before the real `xdg-open` runs. If that exec fails, a retry is skipped until the marker file is deleted.
- If Chrome isn't running, the first open starts Chrome, which can mean a new window. This script never passes a new-window flag.
- Only programs whose `PATH` puts `ops/bin` first are covered. The noodle unit does that. Other apps' links are unaffected.
- Noodle only opens the dashboard root (`http://localhost:3000`), so the navigation limit doesn't matter for it today.
- The unit sets no `DISPLAY` or `WAYLAND_DISPLAY`. The user manager must already have the graphical session environment imported. Omarchy's uwsm does that.

## Foundation Sequence (in order)
1. mise + pnpm installed and verified.
2. Aliases cx, cy, Grok confirmed working.
3. pstack installed from marketplace + potetos-for-everyone (zero-dep fallback).
4. /setup-pstack run once.
5. brainmaxxing installed and seeded with the three standing rules.
6. noodle installed with morning fleet-check + nightly PR-sampler skills.
7. Verification-skill interview completed on a trivial alias-sync / hello-world app.
8. Dr Eggbot reverse-interview used to generate the final one-job spec for Tracefleet Lead (and later the personal bot).

## Observability Layer (the product)
- Fork or adapt agent-otel-kit as the spine.
- Borrow from hermes-otel: nested span hierarchy (agent → llm → tool / skill / subagent); W3C Trace Context propagation; non-blocking multi-backend fan-out; GenAI semantic conventions + provenance attributes.
- Consume Grok Build's native external OTEL stream where possible (avoid re-instrumenting).
- Decision Replay dashboard (Grafana): click a chief-of-staff span, see the full delegation tree.
- Kill-switch scripts (fleet-stop / fleet-start) bound to Hyprland hotkeys.

## 15-Day PoC Path
- Days 1–4: Foundation (steps 1–8).
- Days 5–8: Alias-sync CLI + verification loop proven (one PR ships on evidence alone).
- Days 9–12: agent-otel-kit fork + GenAI/provenance attributes + W3C propagation.
- Days 13–15: Replay dashboard + 90-second demo video + kill-switch test.
- Then apply to Grok for Builders with repo + demo.

## Bots
- Tracefleet Lead (this bot): primary project bot; machine work, coding, verification.
- Personal bot created last, only after the project lane is proven. Dedicated workspace, personal connectors only, native Grok Bot memory only, lane seal in the first line of instructions.
- Bot creation happens in the Grok app (or by Leo). Tracefleet Lead does not create other bots.
- Marketplace first: pstack is already installed. Use Dr Eggbot for new bot specs.

## Tracefleet Lead owns
Everything on the Omarchy box; the Git repo once it exists; implementation of foundation and observability layer; evidence for every claim.

## Ryan owns
Fresh Omarchy install and USB boot; GitHub org/repo creation and access grants; explicit "yes" before any destructive or external action; Grok for Builders submission; final personal-bot creation.

## Next Immediate Action
Finish the fresh Omarchy install, then confirm mise + pnpm + aliases. Report versions and status.
