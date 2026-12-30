# Shift board: what changed, shared constraints, and a notification concept

Prototype on the archived quiet night (`snowmaking.html?mode=operations&case=quiet-2026-12-24`). The team, plan, resource
draws and sample capacities are labelled samples. Forecast guidance only: no equipment commands, assignments or opening
calls.

## What changed? (in the app)

`ShiftBoard.changes(plan, earlier, later)` compares two forecast runs for each board item and zone, over the item's own
hours (every clock hour it overlaps):

- **Snowmaking:** hours within the snowmaking limits, lost or gained; the usable start or end moving 1 h or more; new gusts
  over the limit.
- **Grooming:** hours over the grooming limits.
- **Race:** gusts changing by 5 mph or more; precipitation appearing or clearing.
- **Any item:** new rain or mixed; rain followed by 32 °F or below (refreeze).

Only hours both runs have are compared. If either run is short, the zone reads "Not compared: n of N h missing from <run>",
never better or worse. The 1 h and 5 mph steps only filter what's shown; they aren't new limits.

The board compares runs only when an earlier archived run of the same night is served (`EARLIER` in `assets/mountain.js`).

## Shared constraints

Each item lists what it draws (crew, pumps, water, power). The capacities are the operator's own figures, entered under
**Capacities** and saved on that device. Where items running at the same time draw more than an entered capacity, the board
names:

- the limiting resource;
- the window;
- the competing items.

Times are the effective ones: the actual start and stop once recorded. Held items draw nothing. A resource with no
capacity entered is never flagged. The page infers no real operating capacity.

## Notification and acknowledgment concept (not built; needs separate approval)

Nothing here sends anything. If approved later, a minimal version could look like this:

1. **Trigger.** A new forecast run produces a "worse" change for an item that is planned or in progress: lost usable hours,
   new rain or refreeze, or a new over-limit hour. "Not compared" and "better" never trigger.
2. **Who.** Only the item's owner, from an authenticated team list. Nothing goes out until sign-in and privacy are in place.
3. **What.** One line per item ("Race hill lower snowmaking: 3 fewer usable hours since the 06Z run"), plus a link to the
   board.
4. **Acknowledgment.** The owner taps "Seen". The board shows who saw it and when, next to the change. Acknowledging changes
   no plan and no status.
5. **Limits.** At most one message per item per run. Quiet hours follow the operator's settings. Each channel (email, push,
   SMS) needs its own approval and cost check.
