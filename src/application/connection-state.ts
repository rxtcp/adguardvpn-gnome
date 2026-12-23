import {isTerminalActionRunning} from '../platform/terminal.js';

export const CONNECTING_GRACE_SECONDS = 30;

export class ConnectionState {
    connected = false;
    currentLocation = '';
    private actionInProgress = false;
    actionVersion = 0;
    findingFastest = false;
    connectionRequestedAt = 0;
    statusUnavailableSince = 0;

    get busy(): boolean { return this.actionInProgress || isTerminalActionRunning(); }

    beginAction(): void {
        this.actionInProgress = true;
        this.actionVersion++;
    }

    endAction(): void { this.actionInProgress = false; }

    isStarting(now: number): boolean {
        return this.connectionRequestedAt > 0 &&
            now - this.connectionRequestedAt < CONNECTING_GRACE_SECONDS * 1_000_000;
    }
}
