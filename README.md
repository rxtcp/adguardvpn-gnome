# AdGuard VPN Quick Toggle for GNOME

Unofficial GNOME Shell Quick Settings integration for the official AdGuard VPN
CLI on Fedora Workstation.

**Status:** Working on one real Fedora Workstation installation with AdGuard VPN
CLI v1.8.3. GNOME version-specific compatibility and other Linux distributions
have not yet been independently tested. This is a community project, not an
official AdGuard or GNOME extension.

## Features

- Toggle AdGuard VPN from GNOME Quick Settings with a globe icon.
- Show the active or last connected location as `US -> MIAMI`.
- Browse countries and scroll through cities; display available ping measurements.
- Connect to the global fastest location using AdGuard VPN CLI's `connect -f`.
- Use the ⚡ button next to a country to connect to the city with its lowest reported ping.
- Do not edit existing corporate OpenVPN or NetworkManager connection profiles.
  System-wide routing and DNS still need to be verified when both VPNs are on.
- View the AdGuard VPN General exclusion list and add a domain from GNOME.
- English user interface.

See [extension/README.md](extension/README.md) for UI details and troubleshooting.

## Installation

1. Install and authenticate the official `adguardvpn-cli` separately. The
   vendor's proprietary executable is **not included** in this repository.
2. Install the GNOME Shell extension:

   ```bash
   npm ci
   ./scripts/install-extension.sh
   ```

   Building requires Node.js 22.18 or newer, npm and zip. The installer compiles
   the TypeScript sources and installs the generated JavaScript modules. Node.js
   and npm are build dependencies; the running extension uses GNOME's GJS.

3. Log out of GNOME and log back in, then enable the extension if needed:

   ```bash
   gnome-extensions enable adguardvpn-toggle@chatgpt.local
   ```

For removal, follow [Uninstallation](#uninstallation) below.

The extension uses your desktop user's existing AdGuard VPN profile. Expand
**Exclusions** in the server menu to view the saved General list. Enter a domain
such as `example.com` and select **+** or press Enter. The section stays open and
displays the list returned by the CLI after it confirms the entry. General
exclusions take effect when General mode is active.

Starting a connection opens a terminal such as Ptyxis automatically. If the
CLI asks for the administrator password for TUN, enter it in the terminal and
press Enter. The window closes when the command finishes. The toggle checks
the VPN status before showing it as connected. If the command fails, use
**Retry in Terminal** in the server menu to see the CLI error and try again.
Status checks and normal disconnection run in the background. If no supported
terminal is installed, connection attempts also run in the background.

## Upgrading from an older checkout

If you installed the experimental routing service from an earlier checkout,
follow the [previous version's removal instructions](https://github.com/rxtcp/adguardvpn-gnome/blob/690151cceae21bb7414393356b5e2961653d5f62/docs/site-routing.md#uninstall-and-retained-data)
before upgrading the extension. They cover migration rollback and retained
service data.

If you installed the passwordless connection controller, use the
[previous version's removal instructions](https://github.com/rxtcp/adguardvpn-gnome/blob/0905f722bf0737fbba5de2b9833b1eee57400222/docs/privileged-helper.md#updating-and-rollback)
before upgrading. The old uninstaller retains its separate login profile.
[Optional cleanup of that profile](https://github.com/rxtcp/adguardvpn-gnome/blob/0905f722bf0737fbba5de2b9833b1eee57400222/README.md#optional-cleanup-of-saved-settings-and-login-data)
is documented in the previous README.

## Uninstallation

Disconnect from the toggle or run `adguardvpn-cli disconnect` if you also want
to stop the active VPN session. From the repository root, remove the extension
as your desktop user, then log out and back in:

```bash
./scripts/uninstall-extension.sh
```

To also remove the extension's saved location:

```bash
rm -f -- "${XDG_CONFIG_HOME:-$HOME/.config}/adguardvpn-gnome-toggle/location"
```

AdGuard VPN CLI and its user profile are managed separately by AdGuard.

## Verification

The extension is written in strict TypeScript. The original behavior was
recorded in [docs/behavior-contract.md](docs/behavior-contract.md) and tested
before the refactoring. See [docs/development.md](docs/development.md) for the
module layout, test boundaries and GNOME smoke-test procedure.

AI agents contributing to this repository must follow the instructions in
[AGENTS.md](AGENTS.md).

Run the extension and installation tests:

```bash
npm ci
npm run typecheck
npm run test:coverage
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
for script in scripts/*.sh; do bash -n "$script" || exit 1; done
```

GitHub Actions runs these checks on pushes and pull requests. The coverage
check requires 100% line, branch and function coverage of compiled extension
code. Tests simulate GNOME, subprocesses and the clock, and inspect the ZIP
produced by the real installer.

## Publishing and security

- Do not commit AdGuard credentials, login state, secrets, private keys, real corporate routes, or logs.
- The AdGuard VPN CLI binary is proprietary and is not included in this repository.
- This project is not affiliated with or endorsed by AdGuard.
- Verify behaviour after each CLI/GNOME update. The project currently targets
  one manually tested Fedora environment, not every advertised GNOME version.

## License

This project's original source code and documentation are released under the
[MIT License](LICENSE). The proprietary AdGuard VPN CLI is distributed
separately by its vendor and is **not** covered by this project's license.

