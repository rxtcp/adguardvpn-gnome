import GLib from 'gi://GLib';
import {cleanCliOutput, errorMessage} from '../domain/cli-output.js';
import {generalExclusionsContain, normalizeSiteDomain, parseSiteExclusionMode} from '../domain/site-exclusion.js';
import type {SiteExclusionMode} from '../domain/site-exclusion.js';
import type {ToggleView} from '../domain/types.js';
import type {ConnectionState} from './connection-state.js';
import type {VpnClient} from './vpn-client.js';

export class SiteExclusions {
    constructor(private readonly client: VpnClient, private readonly state: ConnectionState,
        private readonly toggle: Pick<ToggleView, 'reactive'>, private readonly refresh: () => Promise<void>) {}

    async readMode(): Promise<SiteExclusionMode | null> {
        try {
            const result = await this.client.run(['site-exclusions', 'mode'], 6);
            return result.success ? parseSiteExclusionMode(result.output) : null;
        } catch {
            return null;
        }
    }

    async add(input: string): Promise<string> {
        const domain = normalizeSiteDomain(input);
        const {client, state} = this;
        if (client.cancelled)
            throw new Error('Cancelled');
        if (!client.cliPath)
            throw new Error('AdGuard VPN CLI not found');
        if (state.busy || state.findingFastest || state.isStarting(GLib.get_monotonic_time()))
            throw new Error('Wait for the current VPN operation to finish, then try again.');

        state.beginAction();
        this.toggle.reactive = false;
        try {
            const addError = await this.addDomain(domain);
            if (client.cancelled)
                throw new Error('Cancelled');
            if (!await this.verifyDomain(domain, addError))
                throw new Error(addError ?? `${domain} is missing from the General exclusion list.`);
            return domain;
        } finally {
            state.busy = false;
            if (!client.cancelled) {
                this.toggle.reactive = true;
                void this.refresh();
            }
        }
    }

    private async addDomain(domain: string): Promise<string | null> {
        try {
            const result = await this.client.run(['site-exclusions', 'add', '--for-mode', 'general', domain], 30);
            return result.success ? null : cleanCliOutput(result.output).trim() || 'Could not add the domain.';
        } catch (error) {
            return cleanCliOutput(errorMessage(error));
        }
    }

    private async verifyDomain(domain: string, addError: string | null): Promise<boolean> {
        try {
            const result = await this.client.run(['site-exclusions', 'show', '--for-mode', 'general'], 6);
            if (!result.success)
                throw new Error(cleanCliOutput(result.output).trim() || 'Could not read the General exclusion list.');
            return generalExclusionsContain(result.output, domain);
        } catch (error) {
            const reason = `Could not verify the exclusion: ${errorMessage(error)}`;
            throw new Error(addError ? `${addError}\n${reason}` : reason);
        }
    }
}
