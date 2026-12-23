import Gio from 'gi://Gio';
import type {CommandResult} from '../domain/types.js';
import {getCliPath} from '../platform/paths.js';
import {runCli} from '../platform/subprocess.js';

export class VpnClient {
    readonly cliPath = getCliPath();
    private readonly cancellable = new Gio.Cancellable();

    get cancelled(): boolean { return this.cancellable.is_cancelled(); }
    cancel(): void { this.cancellable.cancel(); }

    run(args: readonly string[], timeoutSeconds: number): Promise<CommandResult> {
        if (!this.cliPath)
            return Promise.reject(new Error('AdGuard VPN CLI not found'));
        return runCli(this.cliPath, args, timeoutSeconds, this.cancellable);
    }
}
