import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createEnvironment, plain} from './gnome-environment.mjs';

test('process combines streams and cleans up timers and cancellation handlers', async () => {
    const app = await createEnvironment({includeFunctions: true});
    app.commands.push({output: 'hello', stderr: 'warning', success: false});
    const result = await app.entry.namespace.runCli('/cli', ['status'], 6, new app.Gio.Cancellable());
    assert.deepEqual(plain(result), {success: false, output: 'hello\nwarning'});
    assert.equal(app.timers.size, 0); assert.equal(app.cancelHandlerCount, 0);
});

for (const error of ['spawnError', 'finishError']) test(`process propagates ${error}`, async () => {
    const app = await createEnvironment({includeFunctions: true}); app.commands.push({[error]: 'broken'});
    await assert.rejects(app.entry.namespace.runCli('/cli', [], 1, new app.Gio.Cancellable()), /broken/);
    assert.equal(app.timers.size, 0); assert.equal(app.cancelHandlerCount, 0);
});

test('process timeout forces exit and rejects after completion', async () => {
    const app = await createEnvironment({includeFunctions: true}); app.commands.push({deferred: true});
    const result = app.entry.namespace.runCli('/cli', [], 1, new app.Gio.Cancellable());
    const [id, timer] = [...app.timers][0]; app.timers.delete(id); assert.equal(timer.callback(), false);
    assert.equal(app.processes[0].forced, true); app.processes[0].complete();
    await assert.rejects(result, /Timeout/); assert.equal(app.cancelHandlerCount, 0);
});

for (const terminal of ['xterm', 'kgx']) test(`terminal ${terminal} uses positional arguments for untrusted city`, async () => {
    const app = await createEnvironment({includeFunctions: true, programs: {[terminal]: `/bin/${terminal}`}});
    const location = 'Miami; $(touch /tmp/no)';
    const completion = app.entry.namespace.openActionTerminal('/cli', 'connect', location);
    const argv = app.calls[0].argv;
    assert.equal(argv[1], terminal === 'xterm' ? '-e' : '--');
    assert.equal(argv.at(-1), location); assert.ok(!argv[4].includes(location));
    await app.finishTerminalAction();
    await completion;
});

test('terminal absence and launch errors report the cause', async () => {
    const absent = await createEnvironment({includeFunctions: true, programs: {}});
    assert.throws(() => absent.entry.namespace.openActionTerminal('/cli', 'disconnect'), /No supported terminal found/);
    const broken = await createEnvironment({includeFunctions: true, programs: {kgx: '/bin/kgx'}});
    broken.commands.push({spawnError: 'missing'});
    assert.throws(() => broken.entry.namespace.openActionTerminal('/cli', 'disconnect'), /missing/);
});

for (const disconnectCode of [0, 1]) test(`terminal switch connects only after a successful disconnect (${disconnectCode})`, async t => {
    const temporary = mkdtempSync(join(tmpdir(), 'adguard-terminal-test-'));
    t.after(() => rmSync(temporary, {recursive: true, force: true}));
    const cli = join(temporary, 'adguardvpn-cli');
    const log = join(temporary, 'commands');
    const stub = [
        '#!/usr/bin/env sh',
        'printf "%s\\n" "$@" >> "$CLI_COMMAND_LOG"',
        'if [ "$1" = disconnect ]; then exit "$CLI_DISCONNECT_CODE"; fi',
    ].join('\n');
    writeFileSync(cli, `${stub}\n`, {mode: 0o700});
    const retryDirectory = join(temporary, 'retry');
    mkdirSync(retryDirectory);
    mkdirSync(join(retryDirectory, 'pending'));
    const app = await createEnvironment({includeFunctions: true, retryDirectory, programs: {ptyxis: '/bin/ptyxis'}});
    const completion = app.entry.namespace.openActionTerminal(cli, 'switch', 'New York');
    const argv = app.calls[0].argv;
    const result = spawnSync(argv[2], argv.slice(3), {stdio: 'ignore',
        env: {...process.env, CLI_COMMAND_LOG: log, CLI_DISCONNECT_CODE: String(disconnectCode)}});
    assert.ifError(result.error);
    assert.equal(result.status, disconnectCode);
    const commands = readFileSync(log, 'utf8').trim().split('\n');
    assert.deepEqual(commands, disconnectCode === 0 ? ['disconnect', 'connect', '-l', 'New York'] : ['disconnect']);
    assert.equal(existsSync(retryDirectory), false);
    await app.finishTerminalAction();
    await completion;
});

test('terminal launch failure releases its pending operation', async () => {
    const app = await createEnvironment({includeFunctions: true, programs: {ptyxis: '/bin/ptyxis'}});
    app.commands.push({waitError: 'Terminal rejected the command'});
    const running = app.entry.namespace.openActionTerminal('/cli', 'connect', 'Miami');
    await assert.rejects(running, /Terminal rejected the command/);
    assert.equal(app.entry.namespace.isTerminalActionRunning(), false);
    assert.equal(app.terminalDirectories.size, 0);
    assert.equal(app.timers.size, 0);
});

test('a command that never starts expires and cannot claim the expired retry', async () => {
    const app = await createEnvironment({includeFunctions: true, programs: {ptyxis: '/bin/ptyxis'}});
    const running = app.entry.namespace.openActionTerminal('/cli', 'connect', 'Miami');
    const expired = assert.rejects(running, /terminal did not start/);
    app.advance(11);
    await app.checkTerminalAction();
    await expired;
    assert.equal(app.startTerminalAction(), false);
    assert.equal(app.entry.namespace.isTerminalActionRunning(), false);
    assert.equal(app.terminalDirectories.size, 0);
});

test('an unavailable retry directory prevents the terminal from launching', async () => {
    const app = await createEnvironment({includeFunctions: true, retryDirectoryError: true,
        programs: {ptyxis: '/bin/ptyxis'}});
    assert.throws(() => app.entry.namespace.openActionTerminal('/cli', 'connect', 'Miami'), /prepare the terminal retry/);
    assert.equal(app.calls.length, 0);
    assert.equal(app.terminalDirectories.size, 0);
});


test('a delayed terminal shell cannot invoke the CLI after its retry expired', async t => {
    const temporary = mkdtempSync(join(tmpdir(), 'adguard-terminal-test-'));
    t.after(() => rmSync(temporary, {recursive: true, force: true}));
    const cli = join(temporary, 'adguardvpn-cli');
    const log = join(temporary, 'commands');
    writeFileSync(cli, '#!/bin/sh\nprintf started > "$CLI_COMMAND_LOG"\n', {mode: 0o700});
    const retryDirectory = join(temporary, 'expired');
    const app = await createEnvironment({includeFunctions: true, retryDirectory, programs: {ptyxis: '/bin/ptyxis'}});
    const completion = app.entry.namespace.openActionTerminal(cli, 'disconnect');
    const expired = assert.rejects(completion, /terminal did not start/);
    app.advance(11);
    await app.checkTerminalAction();
    await expired;
    const argv = app.calls[0].argv;
    const result = spawnSync(argv[2], argv.slice(3), {stdio: 'ignore',
        env: {...process.env, CLI_COMMAND_LOG: log}});
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(existsSync(log), false);
});
