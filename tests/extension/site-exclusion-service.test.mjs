import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment, plain} from './gnome-environment.mjs';

const generalList = (...entries) => ['Exclusions for \x1b[1mGENERAL\x1b[0m mode:', ...entries].join('\n');
const addArgs = ['site-exclusions', 'add', '--for-mode', 'general', 'example.com'];
const showArgs = ['site-exclusions', 'show', '--for-mode', 'general'];
const invoked = app => app.calls.map(call => Array.from(call.argv.slice(1)));

async function setup(options) {
    const app = await createEnvironment(options);
    const {VpnClient} = await app.importModule('application/vpn-client.js');
    const {ConnectionState} = await app.importModule('application/connection-state.js');
    const {SiteExclusions} = await app.importModule('application/site-exclusions.js');
    const client = new VpnClient(), state = new ConnectionState();
    const refreshes = [];
    const toggle = {reactive: true};
    const exclusions = new SiteExclusions(client, state, toggle, async () => { refreshes.push('status'); });
    return {app, client, state, exclusions, refreshes};
}

test('passes one normalized domain as a positional argument and confirms it in the general list', async () => {
    const {app, state, exclusions, refreshes} = await setup();
    const entries = [
        '*.other.example', 'пример.рф', '203.0.113.7:443', '[2001:db8::2]:443', '198.51.100.0/24', 'EXAMPLE.COM.',
    ];
    app.commands.push({output: 'Successfully added 1 exclusion'}, {output: generalList(...entries)});
    assert.deepEqual(plain(await exclusions.add(' Example.COM. ')), {domain: 'example.com', entries});
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
    assert.deepEqual(refreshes, ['status']);
    assert.equal(state.busy, false);
});

test('invalid inputs and unavailable CLI spawn no exclusion commands', async () => {
    const {app, exclusions} = await setup();
    for (const input of ['', 'example.com another.org', '--help', 'https://example.com/a',
        '*.example.com', '192.0.2.1', '192.0.2.0/24']) {
        await assert.rejects(exclusions.add(input), /Enter (one ASCII|a) domain/);
    }
    assert.deepEqual(invoked(app), []);
    const missing = await setup({programs: {}});
    await assert.rejects(missing.exclusions.add('example.com'), /CLI not found/);
    assert.deepEqual(invoked(missing.app), []);
});

for (const result of [{output: 'Already in the list'}, {success: false, output: 'Could not apply new settings'}]) {
    test(`a listed domain is confirmed after ${result.output}`, async () => {
        const {app, exclusions} = await setup();
        app.commands.push(result, {output: generalList('example.com')});
        assert.equal((await exclusions.add('example.com')).domain, 'example.com');
        assert.deepEqual(invoked(app), [addArgs, showArgs]);
    });
}

test('similar domains and wildcards do not confirm the requested domain', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({output: 'Successfully added 1 exclusion'}, {output: generalList(
        'news.example.com', 'example.com.other.org', '*.example.com',
    )});
    await assert.rejects(exclusions.add('example.com'), /example\.com is missing from the General exclusion list/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});

for (const output of ['', 'example.com', 'Exclusions for SELECTIVE mode:\nexample.com',
    generalList('INFO: example.com saved'), `INFO: example.com saved\n${generalList()}`]) {
    test(`unexpected list output cannot confirm a write (${JSON.stringify(output)})`, async () => {
        const {app, exclusions} = await setup();
        app.commands.push({}, {output});
        await assert.rejects(exclusions.add('example.com'), /Could not verify the exclusion.*Unexpected CLI output/);
        assert.deepEqual(invoked(app), [addArgs, showArgs]);
    });
}

test('a failed write followed by an empty list preserves the original error', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({spawnError: 'Permission denied'}, {output: generalList()});
    await assert.rejects(exclusions.add('example.com'), /Permission denied/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});

test('failed verification reports both CLI errors without repeating the add', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({success: false, output: '\x1b[31mCould not apply settings\x1b[0m'},
        {success: false, output: 'Could not read settings'});
    await assert.rejects(exclusions.add('example.com'), /Could not apply settings\nCould not verify the exclusion: Could not read settings/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});

test('could not verify a successful write when show fails silently', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({}, {success: false});
    await assert.rejects(exclusions.add('example.com'), /Could not verify the exclusion: Could not read the General exclusion list/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});

test('checks the saved list after an add timeout and never replays the write', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({deferred: true}, {output: generalList()});
    const saving = exclusions.add('example.com');
    const [id, timer] = [...app.timers.entries()][0];
    app.timers.delete(id);
    timer.callback();
    assert.equal(app.processes[0].forced, true);
    app.processes[0].complete();
    await assert.rejects(saving, /Timeout/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});

test('serializes writes and skips verification and status refresh after shutdown', async () => {
    const {app, state, client, exclusions, refreshes} = await setup();
    app.commands.push({deferred: true});
    const saving = exclusions.add('example.com');
    assert.equal(state.busy, true);
    await assert.rejects(exclusions.add('example.com'), /Wait for the current VPN operation/);
    client.cancel();
    app.processes[0].complete();
    await assert.rejects(saving, /Cancelled/);
    await assert.rejects(exclusions.add('example.com'), /Cancelled/);
    assert.deepEqual(invoked(app), [addArgs]);
    assert.deepEqual(refreshes, []);
    assert.equal(state.busy, false);
});

for (const [result, mode] of [
    [{output: 'Current exclusion mode is \x1b[1mGENERAL\x1b[0m'}, 'general'],
    [{output: 'Current exclusion mode is SELECTIVE'}, 'selective'],
    [{output: 'Unrecognized mode'}, null],
    [{success: false, output: 'Could not read mode'}, null],
    [{spawnError: 'Could not start CLI'}, null],
]) test(`reads the current mode without changing it (${JSON.stringify(result)})`, async () => {
    const {app, exclusions} = await setup();
    app.commands.push(result, {}, {output: generalList('example.com')});
    assert.equal(await exclusions.readMode(), mode);
    assert.equal((await exclusions.add('example.com')).domain, 'example.com');
    assert.deepEqual(invoked(app), [['site-exclusions', 'mode'], addArgs, showArgs]);
});


test('a silent add failure is reported when verification finds no saved domain', async () => {
    const {app, exclusions} = await setup();
    app.commands.push({success: false}, {output: generalList()});
    await assert.rejects(exclusions.add('example.com'), /Could not add the domain/);
    assert.deepEqual(invoked(app), [addArgs, showArgs]);
});
