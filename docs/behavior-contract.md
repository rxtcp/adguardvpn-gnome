# Behavior preserved by the refactoring

This contract was recorded against commit `670492a`, before changing production
code. The suite in `tests/extension` first exercised the original extension
through a simulated GNOME environment, with deterministic subprocesses,
filesystem and clock. The remaining assertions exercise the compiled modules.
The extension now uses the CLI directly for all VPN commands.

| Area | Existing behavior |
| --- | --- |
| Executables | Prefer the CLI on PATH, then `/opt/adguardvpn_cli/adguardvpn-cli`. Use that CLI for status, location listing, connect, disconnect, and site exclusions. |
| Preferences | Default to `US`. Read legacy city text and JSON `{location, iso}`. Reject empty, oversized and control-character locations. Save only after a successful connection command or a confirmed CLI status. |
| Locations | Strip terminal control sequences, parse multi-space/tab columns, deduplicate by country code and city, accept decimal points/commas and optional `ms`. Keep missing latency as null. |
| Navigation | Preserve country order. Sort measured cities by ascending latency, then name; put unmeasured cities last. Back remains outside the scrolling area. Reset scroll on navigation and reopening. |
| Connection | Use the saved location for the toggle and disconnect before switching. Selecting the current city does not reconnect. Global fastest uses `connect -f`. Country fastest refreshes latency and requires a measured city. Start the connect command in a supported terminal when available. Close the window when the command exits and check the VPN status. |
| Site exclusions | Expand the menu section to read the General list through the desktop user’s CLI. Add one validated domain with **+** or Enter and display the list from the verification command. Read the active mode without changing it. Serialize saves with connection actions. |
| Status | Poll every eight seconds. Parse explicit connected/disconnected output. `FASTEST` confirms a connection without inventing a city. Unknown status retains the last confirmed indicator state. Discard replies and errors from status checks that began before a newer connection action, and refresh after that action. |
| Grace periods | For 30 seconds after an accepted connection show `Connecting…` and suppress further toggle and server selection requests. Unknown status shows `Checking VPN…` for 12 seconds, then `Status unavailable`. |
| Failures | Offer **Retry in Terminal** after a failed command. Show the captured CLI error for background failures and keep the terminal open for the error after a failed manual retry. Pass the location as a positional argument. Keep connection changes and site exclusion writes serialized until the terminal command completes. A failed disconnect prevents a subsequent connect. |
| Concurrency | Suppress duplicate connection, status and country-fastest operations. Server list refresh and country-fastest lookup share any in-flight list request. Discard status results during a latency lookup. |
| Processes | Capture stdout/stderr, enforce per-command timeout, force exit on cancellation, release timeout and cancellation handlers on completion. |
| Lifecycle | Disable removes the poll timer, cancels subprocesses and destroys the toggle and indicator. Completion after disable must not update the UI. |

The characterization tests intentionally preserve textual status parsing even
when the CLI exit status is nonzero, and preserve the last confirmed indicator
when status becomes unknown. These are existing observable behaviors.

These automated tests do not claim compatibility with every GNOME version or
replace a real GNOME/TUN smoke test.
