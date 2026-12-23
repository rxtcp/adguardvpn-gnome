# Development and verification

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/extension.ts` | GNOME enable/disable and panel integration. |
| `src/domain/` | Typed values, CLI output parsing, location grouping/sorting and preference validation. No GNOME imports. |
| `src/platform/` | Executable discovery, GLib preference files, bounded/cancellable Gio subprocesses and terminal fallback. |
| `src/application/connection-controller.ts` | Connect, disconnect, switch sequencing, and terminal launch and retry. |
| `src/application/status-monitor.ts` | Eight-second polling, confirmed connection state and startup/status grace periods. |
| `src/application/location-selection.ts` | Saved default, country resolution and display labels. |
| `src/application/site-exclusions.ts` | CLI reads for the General exclusion list and saves serialized with connection actions. |
| `src/application/server-catalog.ts` | Shared server listing and country-specific latency selection. |
| `src/ui/` | GNOME toggle/indicator, menu header, navigation and scrollable server buttons. |
| `extension/` | Metadata, documentation and icon copied into the build. |

The TypeScript compiler uses `strict`, `noUncheckedIndexedAccess`,
`noImplicitOverride`, unused-symbol checks and `noEmitOnError`. GNOME API types
come from pinned `@girs` development dependencies. Generated JavaScript retains
the `gi://` and `resource:///` imports and ordinary relative ES module imports;
there is no Node.js runtime or bundler inside GNOME. The types describe GNOME
51; this is a compile-time check, not a claim of live compatibility across all
versions in `metadata.json`. Declaration dependencies use `skipLibCheck`;
application source remains strictly checked.

## Test-first history

1. The behavior contract and 40 JavaScript characterization tests
   were committed while `extension/extension.js` was still the unchanged
   production entry point from `670492a`.
2. The extension was split into TypeScript modules. The same assertions run
   against the compiled entry point; the test loader resolves module imports
   instead of exposing functions from the original monolith.
3. Additional failure, lifecycle, boundary and archive tests enforce full
   coverage of executable extension code in CI.

The extension tests use Node's test runner and VM ES modules, with a fresh
simulated GNOME environment for each scenario. They execute the actual compiled
extension, callbacks, subprocess orchestration and lifecycle. Assertions focus
on arguments, results, notifications, visible state and persisted preferences.
Deferred subprocess completion and a controlled monotonic clock test races,
timeouts and exact grace-period boundaries without sleeping or using a VPN.

Archive tests use Python's standard library. They run the real installer and
uninstaller with a fake `gnome-extensions` command, inspect the ZIP, and resolve
every relative JavaScript import inside it.

```bash
npm ci
npm run typecheck
npm run test:coverage
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
for script in scripts/*.sh; do bash -n "$script" || exit 1; done
```

## Desktop smoke test

After `./scripts/install-extension.sh`, log out/in and enable the extension.
Check the toggle, globe icon and country/city navigation, including scrolling
and the Back button. Connect directly, switch locations, select global/country
fastest, disconnect, then disable/re-enable the extension. Verify saved defaults
after a new login and inspect the Shell journal for errors.

On Fedora, with authorization for a live TUN connection, verify that starting
the connection opens a dedicated terminal. Enter the requested password and
press Enter. Verify that the window closes when the CLI exits and the toggle
shows the confirmed VPN status. Close the terminal during a separate password
prompt and check that the toggle becomes available again. Select
**Retry in Terminal** from the keyboard and verify that a failed manual retry
keeps the error visible until Enter.

Expand **Exclusions** from the keyboard and verify that the saved General list
scrolls and the domain field and **+** button are focusable. With authorization
to update the test VPN profile, add a test domain with Enter and confirm the
displayed list updates in the same section. Verify the mode hint in Selective
mode.

Automated tests do not establish GNOME ABI compatibility, real CLI output on every
release, or live network/tunnel behavior.
