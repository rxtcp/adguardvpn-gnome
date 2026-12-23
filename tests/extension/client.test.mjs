import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment, plain} from './gnome-environment.mjs';

test('path discovery prefers the CLI on PATH over the vendor installation directory', async () => {
    const app = await createEnvironment({programs: {'adguardvpn-cli': '/custom/cli'},
        files: ['/opt/adguardvpn_cli/adguardvpn-cli']});
    const {VpnClient} = await app.importModule('application/vpn-client.js');
    const client = new VpnClient();
    await client.run(['status'], 6);
    assert.deepEqual(plain(app.calls[0].argv), ['/custom/cli', 'status']);
});

test('path discovery falls back to the CLI in the vendor installation directory', async () => {
    const app = await createEnvironment({programs: {}, files: ['/opt/adguardvpn_cli/adguardvpn-cli']});
    const {VpnClient} = await app.importModule('application/vpn-client.js');
    const client = new VpnClient();
    await client.run(['list-locations'], 20);
    assert.deepEqual(plain(app.calls[0].argv), ['/opt/adguardvpn_cli/adguardvpn-cli', 'list-locations']);
});

test('an unavailable CLI rejects the call without spawning a process', async () => {
    const app = await createEnvironment({programs: {}});
    const {VpnClient} = await app.importModule('application/vpn-client.js');
    const client = new VpnClient();
    await assert.rejects(client.run(['status'], 6), /CLI not found/);
    assert.equal(app.calls.length, 0);
});

test('cancellation forces exit, rejects and releases all resources', async () => {
    const app = await createEnvironment(); const {VpnClient} = await app.importModule('application/vpn-client.js');
    const client = new VpnClient(); app.commands.push({deferred: true});
    const operation = client.run(['status'], 6);
    client.cancel(); assert.equal(client.cancelled, true); assert.equal(app.processes[0].forced, true);
    app.processes[0].complete(); await assert.rejects(operation, /Cancelled/);
    assert.equal(app.timers.size, 0); assert.equal(app.cancelHandlerCount, 0);
});
