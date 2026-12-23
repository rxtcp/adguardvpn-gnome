# AdGuard VPN Quick Toggle — GNOME

Local GNOME Shell extension for Fedora Workstation.

## Features

- **AdGuard VPN** toggle in GNOME Quick Settings.
- Custom globe icon for the toggle, server menu header, and top panel. The corporate OpenVPN icon is not changed.
- Status updates every eight seconds via the desktop user's `adguardvpn-cli status`.
- The toggle shows `Connecting…` while a connection starts and `Status unavailable`
  if the CLI cannot confirm the status after the startup grace period.
- Compact server labels without unnecessary prefixes or terminal escape codes.
- Country code and city on the toggle, such as `US -> MIAMI`. The server menu header shows `Default: US -> MIAMI`.
- The last connected location and country code are saved across GNOME sessions. Older preferences containing only a city name are supported.
- With no saved history, the initial location is the United States (`connect -l US`). After a successful connection, the last connected location becomes the default.
- Selecting a city does not change the saved default until the connection succeeds. Active CLI connections are also detected via `adguardvpn-cli status` while the extension is running.
- Country and city names come directly from `adguardvpn-cli list-locations`, with no translation.
- Select a country, then a city, using the same scrollable view. The **Back to countries** button stays visible above long city lists.
- A lightning button (⚡) next to each country checks the latest available latency measurements and connects to that country's city with the lowest reported ping.
- The **⚡ Connect to fastest server** action uses AdGuard VPN CLI's built-in `connect -f` option to select the fastest location globally.
- City lists show available ping measurements in milliseconds and sort measured cities from lowest to highest latency. Locations without ping data appear at the end. Country-specific fastest selection reports an error if no valid ping values are available.
- Both country and city lists support mouse-wheel and touchpad scrolling. The scroll area adapts to screen height and resets to the top when navigating or reopening the menu.
- A system panel indicator is displayed while the VPN is connected.

When you start a connection, the extension opens Ptyxis or another supported
terminal. Enter the administrator password there if the CLI requests it and
press Enter. The window closes when the command finishes, and the extension
checks the VPN status. Connection changes and site exclusion saves wait for
the terminal command to finish. If it fails, select **Retry in Terminal** to
try again. A failed manual retry keeps the terminal open so you can read the
error. Press Enter to close that window.

## Site exclusions

Expand **Exclusions** in the AdGuard VPN menu to see the saved General list.
Enter one domain or subdomain, such as `example.com` or `news.example.com`, and
select **+** or press Enter. Collapse **Exclusions** to return to the server list.
Use an ASCII domain name without a URL, port, or wildcard. For international
domains, enter the Punycode form. AdGuard VPN stores the entry in its General
list, where listed domains bypass the VPN while General mode is active. If Selective mode is active, the saved entry becomes effective when you
switch to General mode in the CLI.

The list refreshes when the CLI confirms the saved entry. Reopen **Exclusions**
to see changes made outside the extension or the result of a save that finished
after you closed the menu.

## Installation

Check your GNOME Shell version (the metadata lists GNOME 45–51; these versions
have **not** all been individually tested):

```bash
gnome-shell --version
```

From the repository root, install the extension with:

```bash
npm ci
./scripts/install-extension.sh
```

Node.js 22.18 or newer, npm and zip are required for building. Source modules live
in `src/`; `npm run build` compiles them to `dist/` and copies the metadata and
icon. The installer packages the entire `dist/` directory so relative module
imports remain intact. The installed extension runs with GJS and needs no npm
packages at runtime.

Log out of GNOME and log in again. Then enable the extension:

```bash
gnome-extensions enable adguardvpn-toggle@chatgpt.local
```

Open GNOME Quick Settings from the Wi-Fi/sound/power area at the top right. The **AdGuard VPN** toggle should appear.

If the toggle is missing, install the **Extensions** application (`sudo dnf install gnome-extensions-app`) and verify that the extension is enabled.

## Troubleshooting

```bash
gnome-extensions info adguardvpn-toggle@chatgpt.local
journalctl --user -b | grep -i 'AdGuard VPN'
adguardvpn-cli status
```

If permissions are an issue, run `adguardvpn-cli connect` manually in a terminal once and follow AdGuard's prompts. The extension deliberately does not configure unrestricted root access.

The extension was tested manually on one Fedora GNOME desktop. Wider
compatibility has not been verified.
Publishing to extensions.gnome.org is a **separate** review and submission
process; merely making a GitHub repository public does not submit it there.
