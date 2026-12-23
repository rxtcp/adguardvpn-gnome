import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {cleanCliOutput, errorMessage} from '../domain/cli-output.js';
import type {ConnectionRequest, ToggleView} from '../domain/types.js';
import {openActionTerminal, type TerminalAction} from '../platform/terminal.js';
import type {ConnectionState} from './connection-state.js';
import type {LocationSelection} from './location-selection.js';
import type {VpnClient} from './vpn-client.js';

export class ConnectionController {
    private terminalRetry: {cliPath: string; action: TerminalAction; location: string} | null = null;

    constructor(private readonly client: VpnClient, private readonly state: ConnectionState,
        private readonly selection: LocationSelection, private readonly view: ToggleView,
        private readonly refresh: () => Promise<void>,
        private readonly setRetryAvailable: (available: boolean) => void) {}

    async toggle(): Promise<void> {
        const {client, state, view} = this;
        const {cliPath} = client;
        view.checked = state.connected;
        if (state.busy || state.findingFastest || client.cancelled)
            return;
        if (state.isStarting(GLib.get_monotonic_time()))
            return;
        if (!cliPath) {
            Main.notify('AdGuard VPN', 'AdGuard VPN CLI not found');
            return;
        }
        if (!state.connected) {
            await this.connect({kind: 'location', location: this.selection.preferred.location});
            return;
        }
        this.clearTerminalRetry();
        state.beginAction();
        view.reactive = false;
        state.connectionRequestedAt = 0;
        view.subtitle = 'Disconnecting…';
        try {
            const result = await client.run(['disconnect'], 25);
            if (!result.success)
                throw new Error(result.output || 'Command failed');
        } catch (error) {
            this.reportFailure(cliPath, error, 'disconnect');
        } finally {
            this.finishAction();
        }
    }

    async connect(request: ConnectionRequest): Promise<boolean> {
        const {client, state, view, selection} = this;
        const {cliPath} = client;
        if (state.busy || state.findingFastest || client.cancelled || !cliPath ||
            state.isStarting(GLib.get_monotonic_time()))
            return false;
        this.clearTerminalRetry();
        if (request.kind === 'location' && state.connected &&
            state.currentLocation.toLowerCase() === request.location.toLowerCase()) {
            selection.remember(request.location, request.iso);
            return false;
        }
        state.beginAction();
        view.reactive = false;
        view.subtitle = 'Connecting…';
        let needsDisconnect = state.connected;
        try {
            if (needsDisconnect) {
                const disconnected = await client.run(['disconnect'], 25);
                if (!disconnected.success)
                    throw new Error(disconnected.output || 'Could not disconnect from the previous server');
                needsDisconnect = false;
            }
            const action = request.kind === 'fastest' ? 'fastest' : 'connect';
            const location = request.kind === 'location' ? request.location : '';
            const terminal = openActionTerminal(cliPath, action, location, 'automatic');
            let output = '';
            if (terminal) {
                view.subtitle = 'Waiting for terminal…';
                if (!await terminal)
                    throw new Error('The terminal command failed or was cancelled');
            } else {
                const args = action === 'fastest' ? ['connect', '-f'] : ['connect', '-l', location];
                const connected = await client.run(args, 30);
                if (!connected.success)
                    throw new Error(connected.output || 'Could not connect to the server');
                output = connected.output;
            }
            if (client.cancelled)
                return true;
            state.connectionRequestedAt = GLib.get_monotonic_time();
            state.statusUnavailableSince = 0;
            if (request.kind === 'fastest') {
                const match = cleanCliOutput(output).match(/^Successfully Connected to\s+(.+?)\s*$/im);
                if (match)
                    selection.remember(match[1]!);
            } else {
                selection.remember(request.location, request.iso);
            }
        } catch (error) {
            state.connectionRequestedAt = 0;
            const mode = request.kind === 'fastest'
                ? (needsDisconnect ? 'switch-fastest' : 'fastest')
                : (needsDisconnect ? 'switch' : 'connect');
            this.reportFailure(cliPath, error, mode, request.kind === 'location' ? request.location : '');
        } finally {
            this.finishAction();
        }
        return true;
    }

    async retryInTerminal(): Promise<void> {
        const retry = this.terminalRetry;
        if (!retry || this.state.busy)
            return;
        let completion: Promise<boolean>;
        try {
            const terminal = openActionTerminal(retry.cliPath, retry.action, retry.location);
            if (!terminal)
                throw new Error('No supported terminal found');
            completion = terminal;
        } catch (error) {
            Main.notify('AdGuard VPN', `Could not open a terminal: ${errorMessage(error)}`);
            return;
        }
        this.clearTerminalRetry();
        this.state.beginAction();
        this.view.reactive = false;
        this.view.subtitle = 'Waiting for terminal…';
        try {
            await completion;
        } catch (error) {
            if (!this.client.cancelled) {
                this.terminalRetry = retry;
                this.setRetryAvailable(true);
                Main.notify('AdGuard VPN', `Could not open a terminal: ${errorMessage(error)}`);
            }
        } finally {
            this.finishAction();
        }
    }

    clearTerminalRetry(): void {
        this.terminalRetry = null;
        this.setRetryAvailable(false);
    }

    private reportFailure(cliPath: string, error: unknown, action: TerminalAction, location = ''): void {
        if (this.client.cancelled)
            return;
        this.terminalRetry = {cliPath, action, location};
        this.setRetryAvailable(true);
        const summary = action === 'disconnect' ? 'Could not disconnect' : 'Could not connect';
        Main.notify('AdGuard VPN', `${summary}: ${errorMessage(error)}\nSelect Retry in Terminal from the server menu.`);
    }

    private finishAction(): void {
        this.state.endAction();
        if (!this.client.cancelled) {
            this.view.reactive = true;
            void this.refresh();
        }
    }
}
