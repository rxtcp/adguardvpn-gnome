import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export type TerminalAction = 'connect' | 'switch' | 'fastest' | 'switch-fastest' | 'disconnect';
const STARTUP_TIMEOUT_SECONDS = 10;

let terminalActionRunning = false;

export function isTerminalActionRunning(): boolean {
    return terminalActionRunning;
}

export function openActionTerminal(cliPath: string, action: TerminalAction, location = ''): Promise<void> {
    const terminal = ['ptyxis', 'kgx', 'gnome-terminal', 'konsole', 'xterm']
        .map(name => GLib.find_program_in_path(name)).find(path => path !== null);
    if (!terminal)
        throw new Error('No supported terminal found');

    const directory = GLib.dir_make_tmp('adguardvpn-gnome-retry-XXXXXX');
    const pending = `${directory}/pending`;
    if (GLib.mkdir_with_parents(pending, 0o700) !== 0) {
        GLib.rmdir(directory);
        throw new Error('Could not prepare the terminal retry');
    }
    // The atomic rename lets the shell claim the retry, or the launcher cancel it before it starts.
    // The shell drops its marker when the VPN action returns, even if the terminal window stays open.
    const script = [
        'session=$1',
        'shift',
        'finish() { rmdir -- "$session/running" "$session" 2>/dev/null || :; }',
        'trap finish EXIT',
        'trap "exit 129" HUP',
        'trap "exit 130" INT',
        'trap "exit 143" TERM',
        'mv -T -- "$session/pending" "$session/running" || exit 1',
        // User-provided values are positional arguments, never shell source.
        'case "$2" in',
        '  connect) "$1" connect -l "$3" ;;',
        '  switch) "$1" disconnect && "$1" connect -l "$3" ;;',
        '  fastest) "$1" connect -f ;;',
        '  switch-fastest) "$1" disconnect && "$1" connect -f ;;',
        '  disconnect) "$1" disconnect ;;',
        '  *) exit 2 ;;',
        'esac',
        'result=$?',
        'finish',
        'trap - EXIT',
        'if [ "$result" -ne 0 ]; then',
        '  printf "\\nAdGuard VPN error. Press Enter to close this window..."',
        '  read -r _',
        'fi',
        'exit "$result"',
    ].join('\n');
    const prefix = terminal.endsWith('/xterm') ? ['-e'] : ['--'];
    let launcher: Gio.Subprocess;
    try {
        launcher = Gio.Subprocess.new([terminal, ...prefix, 'bash', '-c', script, 'adguardvpn',
            directory, cliPath, action, location], Gio.SubprocessFlags.NONE);
    } catch (error) {
        GLib.rmdir(pending);
        GLib.rmdir(directory);
        throw error;
    }

    terminalActionRunning = true;
    return waitForTerminalAction(launcher, directory, pending).finally(() => { terminalActionRunning = false; });
}

function waitForTerminalAction(launcher: Gio.Subprocess, directory: string, pending: string): Promise<void> {
    const marker = Gio.File.new_for_path(directory);
    const deadline = GLib.get_monotonic_time() + STARTUP_TIMEOUT_SECONDS * 1_000_000;
    let checkedStartup = false;
    return new Promise((resolve, reject) => {
        const check = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!marker.query_exists(null)) {
                resolve();
                return GLib.SOURCE_REMOVE;
            }
            if (!checkedStartup && GLib.get_monotonic_time() >= deadline) {
                checkedStartup = true;
                if (GLib.rmdir(pending) === 0) {
                    GLib.rmdir(directory);
                    reject(new Error('The terminal did not start the VPN command.'));
                    return GLib.SOURCE_REMOVE;
                }
            }
            return GLib.SOURCE_CONTINUE;
        });
        // A successful launcher may have delegated the command to another process.
        launcher.wait_check_async(null, (_source, result) => {
            try {
                launcher.wait_check_finish(result);
            } catch (error) {
                if (GLib.rmdir(pending) === 0) {
                    GLib.rmdir(directory);
                    GLib.Source.remove(check);
                    reject(error);
                }
            }
        });
    });
}
