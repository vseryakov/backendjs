// Run: node --test tests/workers.test.js
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cluster = require('node:cluster');
const { isMainThread } = require('node:worker_threads');
const lib = require('../lib/lib');
const logger = require('../lib/logger');

logger.setLevel('none');

// Like jobs.test.js, workers run this entry point without registering tests.
if (cluster.isWorker || !isMainThread) {
    process.on('pool:echo', msg => lib.notifyServer({ ...msg, __op: 'pool:reply' }));
    process.on('repl:init', msg => lib.notifyServer({ ...msg, __op: 'pool:repl' }));
    process.on('app:exit', () => {
        process.exit(0);
    });
    process.on('pool:block', () => {
        lib.notifyServer('pool:blocked');
        while (true) {}
    });
    lib.notifyServer({
        __op: 'pool:ready',
        type: process.env.BKJS_WORKER_TYPE,
        env: process.env.POOL_TEST,
        argv: process.argv.slice(2),
        thread: !isMainThread,
        pid: process.pid,
    });
    return;
}

async function waitFor(check, message = 'condition') {
    const deadline = Date.now() + 8000;
    while (!check()) {
        assert.ok(Date.now() < deadline, `Timed out waiting for ${message}: ${check.toString()}`);
        await lib.sleep(10);
    }
}

function setup(t, threads, options = {}) {
    t.mock.method(lib.respawn, 'check', callback => setTimeout(callback, 20));
    const pool = new lib.WorkerPool({ threads, count: 2, ...options });
    const messages = [];
    const online = [];
    const exits = [];
    const spawned = [];
    const originalFork = pool.fork.bind(pool);
    pool.fork = () => {
        const worker = originalFork();
        const entry = { worker, done: false };
        entry.exited = new Promise(resolve => worker.once('exit', () => {
            entry.done = true;
            resolve();
        }));
        spawned.push(entry);
        worker.on('message', msg => messages.push({ worker, ...msg }));
        return worker;
    };
    const onOnline = worker => { if (worker.worker_type === pool.name) online.push(worker); };
    const onExit = worker => { if (worker.worker_type === pool.name) exits.push(worker); };
    process.on('worker:online', onOnline);
    process.on('worker:exit', onExit);
    t.after(async () => {
        pool.stop();
        for (const { worker, done } of spawned) {
            if (!done) lib.killWorker(worker, 'SIGKILL');
        }
        await Promise.all(spawned.map(x => x.exited));
        process.removeListener('worker:online', onOnline);
        process.removeListener('worker:exit', onExit);
    });
    const ready = () => waitFor(() => pool.workers.length === pool.count &&
        pool.workers.every(worker => messages.some(x => x.worker === worker && x.__op === 'pool:ready')), 'workers ready');
    return { pool, messages, online, exits, spawned, ready };
}

for (const threads of [false, true]) {
    describe(`WorkerPool ${threads ? 'threads' : 'processes'}`, { concurrency: false, timeout: 20000 }, () => {

        it('starts once, forwards env and arguments, and initializes metadata', async t => {
            const { pool, messages, ready, online } = setup(t, threads, { env: { POOL_TEST: 'forwarded' } });
            assert.equal(pool.start(), true);
            assert.equal(pool.start(), undefined);
            await ready();
            assert.equal(pool.workers.length, 2);
            assert.equal(online.length, 2);
            assert.equal(new Set(pool.workers.map(x => x.id)).size, 2);
            for (const worker of pool.workers) {
                assert.equal(worker.worker_type, pool.name);
                assert.ok(worker.start_time > 0);
                assert.equal(worker.ping_time, worker.start_time);
                const msg = messages.find(x => x.worker === worker && x.__op === 'pool:ready');
                assert.equal(msg.type, pool.name);
                assert.equal(msg.env, 'forwarded');
                assert.equal(msg.thread, threads);
                assert.deepEqual(msg.argv, process.argv.slice(2));
                assert.equal(msg.pid === process.pid, threads);
            }
        });

        it('supports an empty pool and repeated start/stop without signal leaks', t => {
            const listeners = process.listenerCount('SIGUSR2');
            const { pool } = setup(t, threads, { count: 0 });
            assert.equal(process.listenerCount('SIGUSR2'), listeners);
            for (let i = 0; i < 3; i++) {
                pool.start();
                pool.start();
                assert.equal(process.listenerCount('SIGUSR2'), listeners + 1);
                pool.stop();
                pool.stop();
                assert.equal(pool.ready, false);
                assert.deepEqual(pool.workers, []);
                assert.equal(process.listenerCount('SIGUSR2'), listeners);
            }
        });

        it('sends, broadcasts, and forwards messages with their worker', async t => {
            const { pool, messages, ready } = setup(t, threads);
            pool.start();
            await ready();
            assert.equal(pool.send(pool.workers[0], { __op: 'pool:echo', value: 42 }), true);
            await waitFor(() => messages.some(x => x.__op === 'pool:reply'));
            assert.equal(messages.find(x => x.__op === 'pool:reply').worker, pool.workers[0]);
            assert.equal(messages.find(x => x.__op === 'pool:reply').value, 42);
            const received = [];
            const listener = (msg, worker) => received.push({ msg, worker });
            process.on('pool:reply', listener);
            t.after(() => process.removeListener('pool:reply', listener));
            pool.broadcast('pool:echo');
            await waitFor(() => received.length === 2);
            assert.deepEqual(new Set(received.map(x => x.worker)), new Set(pool.workers));
            assert.equal(pool.send({}, 'pool:echo'), false);
            assert.doesNotThrow(() => pool.onMessage(pool.workers[0], null));
        });

        it('replaces crashed workers without exceeding count', async t => {
            const { pool, ready, exits } = setup(t, threads);
            pool.start();
            await ready();
            const old = pool.workers.slice();
            old.forEach(worker => pool.kill(worker, 'SIGKILL'));
            await waitFor(() => exits.length === 2);
            await ready();
            assert.equal(pool.workers.length, 2);
            assert.ok(pool.workers.every(x => !old.includes(x)));
        });

        it('does not respawn after stop, even with a pending respawn', async t => {
            const { pool, ready, exits, spawned } = setup(t, threads, { count: 1 });
            const pending = [];
            t.mock.method(lib.respawn, 'check', cb => pending.push(cb));
            pool.start();
            await ready();
            pool.kill(pool.workers[0]);
            await waitFor(() => exits.length === 1 && pending.length === 1);
            pool.stop();
            pending[0]();
            assert.equal(spawned.length, 1);
            assert.deepEqual(pool.workers, []);
            pool.start();
            pending[0]();
            await ready();
            assert.equal(spawned.length, 2);
        });

        it('restarts sequentially and emits online for every replacement', async t => {
            const { pool, ready, online, exits } = setup(t, threads, { count: 3 });
            pool.start();
            await ready();
            const old = pool.workers.slice();
            const sequence = [];
            const onExit = worker => { if (old.includes(worker)) sequence.push('exit'); };
            const onOnline = worker => { if (worker.worker_type === pool.name) sequence.push('online'); };
            process.on('worker:exit', onExit);
            process.on('worker:online', onOnline);
            t.after(() => {
                process.removeListener('worker:exit', onExit);
                process.removeListener('worker:online', onOnline);
            });
            pool.startRestart();
            await waitFor(() => exits.length === 3 && online.length === 6);
            await ready();
            assert.deepEqual(sequence, ['exit', 'online', 'exit', 'online', 'exit', 'online']);
            assert.ok(pool.workers.every(x => !old.includes(x)));
            assert.equal(pool.restarting.length, 0);
        });

        it('continues a rolling restart if its replacement fails before online', async t => {
            const { pool, ready, exits } = setup(t, threads);
            pool.start();
            await ready();
            const old = pool.workers.slice();
            const onOnline = pool.onOnline.bind(pool);
            let failed;
            t.mock.method(pool, 'onOnline', worker => {
                if (!failed) {
                    failed = worker;
                    pool.kill(worker);
                } else {
                    onOnline(worker);
                }
            });
            pool.startRestart();
            await waitFor(() => exits.length === 3);
            await ready();
            assert.ok(pool.workers.every(x => x !== failed && !old.includes(x)));
        });

        it('does not overfill the pool when a delayed respawn is no longer needed', async t => {
            const { pool, ready, exits, spawned } = setup(t, threads, { count: 1 });
            const pending = [];
            t.mock.method(lib.respawn, 'check', cb => pending.push(cb));
            pool.start();
            await ready();
            pool.kill(pool.workers[0]);
            await waitFor(() => exits.length === 1 && pending.length === 1);
            pool.fork();
            pending[0]();
            await ready();
            assert.equal(spawned.length, 2);
            assert.equal(pool.workers.length, 1);
        });

        it('handles SIGUSR2 and ignores restarts after stop', async t => {
            const { pool, ready, exits } = setup(t, threads, { count: 1 });
            const listeners = process.listeners('SIGUSR2');
            pool.start();
            await ready();
            const handler = process.listeners('SIGUSR2').find(x => !listeners.includes(x));
            assert.equal(typeof handler, 'function');
            handler();
            await waitFor(() => exits.length === 1);
            await ready();
            pool.stop();
            pool.startRestart();
            assert.equal(pool.restarting, undefined);
        });

        it('assigns contiguous unique REPL ports and reuses a freed port', async t => {
            const { pool, messages, ready, exits } = setup(t, threads, { count: 4, replPort: 19000 });
            pool.start();
            await ready();
            await waitFor(() => messages.filter(x => x.__op === 'pool:repl').length === 4);
            assert.deepEqual(pool.workers.map(x => x.repl_port).sort(), [19000, 19001, 19002, 19003]);
            const worker = pool.workers[1];
            const port = worker.repl_port;
            pool.kill(worker);
            await waitFor(() => exits.length === 1);
            await ready();
            assert.equal(pool.workers.at(-1).repl_port, port);
        });

        it('refreshes heartbeat timestamps without killing responsive workers', async t => {
            const { pool, ready, exits } = setup(t, threads, { pingInterval: 30, deadInterval: 2000, killInterval: 4000 });
            pool.start();
            await ready();
            await waitFor(() => pool.workers.every(x => x.ping_time > x.start_time && x.ask_time > 0));
            assert.equal(exits.length, 0);
        });

        it('disables pings unless deadInterval exceeds pingInterval', async t => {
            const { pool, ready } = setup(t, threads, { count: 1, pingInterval: 20, deadInterval: 20 });
            pool.start();
            await ready();
            await lib.sleep(80);
            assert.equal(pool.workers[0].ask_time, undefined);
        });

        it('requests graceful exit before forcing a dead worker to terminate', async t => {
            const { pool, ready, exits } = setup(t, threads, { count: 1, pingInterval: 100, deadInterval: 200, killInterval: 300 });
            pool.start();
            await ready();
            const worker = pool.workers[0];
            let code;
            worker.once('exit', value => { code = value; });
            worker.ping_time = 1;
            await waitFor(() => exits.includes(worker));
            assert.ok(worker.kill_time > 0);
            assert.equal(code, 0);
            await ready();
        });

        it('contains errors in message listeners and ignores messages after stop', async t => {
            const { pool, ready } = setup(t, threads, { count: 1 });
            pool.start();
            await ready();
            let calls = 0;
            const listener = () => { calls++; throw new Error('test listener'); };
            process.on('pool:throw', listener);
            t.after(() => process.removeListener('pool:throw', listener));
            const worker = pool.workers[0];
            assert.doesNotThrow(() => pool.onMessage(worker, { __op: 'pool:throw' }));
            assert.equal(calls, 1);
            pool.stop();
            pool.onMessage(worker, { __op: 'pool:throw' });
            assert.equal(calls, 1);
        });

        it('warns about dead workers without killing when killInterval is disabled', async t => {
            const { pool, ready } = setup(t, threads, { count: 1, pingInterval: 30, deadInterval: 100 });
            pool.start();
            await ready();
            const worker = pool.workers[0];
            pool.send(worker, 'pool:block');
            await waitFor(() => worker.dead_time > 0);
            assert.equal(pool.workers[0], worker);
            assert.equal(worker.kill_time, undefined);
        });

        it('escalates an unresponsive worker to forced termination and replaces it', async t => {
            const { pool, messages, ready, exits } = setup(t, threads, { count: 1, pingInterval: 30, deadInterval: 500, killInterval: 600 });
            pool.start();
            await ready();
            const worker = pool.workers[0];
            pool.send(worker, 'pool:block');
            await waitFor(() => messages.some(x => x.__op === 'pool:blocked'));
            await waitFor(() => exits.includes(worker));
            assert.ok(worker.kill_time > 0);
            await ready();
            assert.notEqual(pool.workers[0], worker);
        });
    });
}
