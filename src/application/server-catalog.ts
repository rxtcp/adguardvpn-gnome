import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {errorMessage} from '../domain/cli-output.js';
import {findLowestPing, parseLocations} from '../domain/locations.js';
import type {ServerLocation, ToggleView} from '../domain/types.js';
import type {ConnectionController} from './connection-controller.js';
import type {ConnectionState} from './connection-state.js';
import type {VpnClient} from './vpn-client.js';

export class ServerCatalog {
    private locationsRequest: Promise<ServerLocation[] | null> | null = null;

    constructor(private readonly client: VpnClient, private readonly state: ConnectionState,
        private readonly view: ToggleView, private readonly onLocations: (locations: ServerLocation[]) => void,
        private readonly controller: ConnectionController, private readonly refresh: () => Promise<void>) {}

    async load(): Promise<void> {
        if (!this.client.cliPath || this.locationsRequest || this.client.cancelled)
            return;
        try {
            if (!await this.getLocations(20))
                throw new Error('Could not load server list');
        } catch (error) {
            if (!this.client.cancelled)
                console.warn(`AdGuard VPN: cannot load locations: ${errorMessage(error)}`);
        }
    }

    async connectFastestInCountry(iso: string): Promise<void> {
        const {client, state} = this;
        if (!client.cliPath || state.busy || state.findingFastest || client.cancelled ||
            state.isStarting(GLib.get_monotonic_time()))
            return;
        this.controller.clearTerminalRetry();
        state.findingFastest = true;
        this.view.subtitle = `Checking ping: ${iso}…`;
        let fastest: ServerLocation | null = null;
        try {
            const locations = await this.getLocations(25);
            if (!locations)
                throw new Error('Could not refresh server latency');
            fastest = findLowestPing(locations, iso);
            if (!fastest)
                throw new Error(`No ping data available for ${iso}`);
        } catch (error) {
            if (!client.cancelled)
                Main.notify('AdGuard VPN', `Fastest server selection failed: ${errorMessage(error)}`);
        } finally {
            state.findingFastest = false;
        }
        if (client.cancelled)
            return;
        if (fastest && await this.controller.connect({kind: 'location', location: fastest.city, iso: fastest.iso}))
            return;
        void this.refresh();
    }

    private getLocations(timeoutSeconds: number): Promise<ServerLocation[] | null> {
        this.locationsRequest ??= this.fetchLocations(timeoutSeconds).finally(() => {
            this.locationsRequest = null;
        });
        return this.locationsRequest;
    }

    private async fetchLocations(timeoutSeconds: number): Promise<ServerLocation[] | null> {
        const result = await this.client.run(['list-locations'], timeoutSeconds);
        if (!result.success) {
            if (result.output)
                throw new Error(result.output);
            return null;
        }
        const locations = parseLocations(result.output);
        if (!this.client.cancelled)
            this.onLocations(locations);
        return locations;
    }
}
