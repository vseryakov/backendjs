
/**
 * To test different queues:
 *
 * Default, all workers: `BKJS_ROLES=worker-sys,worker-jobs node --test tests/jobs.test.js`
 *
 * Redis queue with Redis cache: `BKJS_ROLES=redis,redis-jobs node --test tests/jobs.test.js`
 *
 * Redis queue with worker cache: `BKJS_ROLES=redis-jobs,worker-sys node --test tests/jobs.test.js`
 *
 * NATS queue with Redis cache: `BKJS_ROLES=redis,nats-jobs node --test tests/jobs.test.js`
 *
 * SQS queue with Redis cache: `BKJS_ROLES=redis,sqs-jobs node --test tests/jobs.test.js`
 *
 * Sqlite queue with Redis cache: `BKJS_ROLES=redis,sqlite,db-jobs node --test tests/jobs.test.js`
 *
 * Sqlite queue with worker cache: `BKJS_ROLES=worker-sys,sqlite,db-jobs node --test tests/jobs.test.js`
 *
 * Postgres queue with Redis cache: `BKJS_ROLES=redis,postgres,db-jobs node --test tests/jobs.test.js`
 *
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, lib, jobs, queue } = require("../");
const { astart, astop, start, mock } = require("./utils");

const roles = process.env.BKJS_ROLES || "worker-sys,worker-jobs";

const skip = roles.includes("worker-jobs");

if (lib.isWorkerOrThread) {
    return start({ roles });
}

let queueName;

describe("Jobs tests", async () => {

    before(async () => {
        await astart({ roles })

        queueName = jobs.workerQueue[0];

        if (process.env.BKJS_PURGE) {
            await queue.apurge(queueName);
            await lib.sleep(1000)
        }

    });

    after(async () => {
        await astop();
    });

    await it("no internal modules", async () => {
        var err;
        mock.shutdownJob = (opts, cb) => { err = opts.err; cb() }

        await jobs.asubmit({ job: { "app.configureApp": {} } }, { queueName: "local" });
        await lib.sleep(100)

        assert.strictEqual(err?.code, "UnknownMethod");
        mock.shutdownJob = undefined;
    });

    await it("run local job", async () => {
        const file = app.tmpDir + "/jobl1.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        await jobs.asubmit({ job: { "mock.testJob": { file, data: "local" } } }, { queueName: "local" });
        await lib.sleep(100)

        const data = lib.readFileSync(file);
        assert.match(data, /local/);

    });

    await it("run simple job", async () => {
        var file = app.tmpDir + "/job1.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName };

        await jobs.asubmit({ job: { "mock.testJob": { file, data: "job" } } }, opts);
        await lib.sleep(500)

        const data = lib.readFileSync(file);
        assert.match(data, /job/);
    });

    await it("run cancel job", async () => {
        const file = app.tmpDir + "/job2.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName };

        await jobs.asubmit({ job: { "mock.testJob": { file, cancel: "job2", timeout: 5000 } } }, opts);
        await lib.sleep(500)

        jobs.cancel("job2");
        await lib.sleep(500);

        const data = lib.readFileSync(file);
        assert.match(data, /cancelled/);
    });

    await it("serialize with uniqueKey", { skip }, async () => {
        const file = app.tmpDir + "/job5.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName, visibilityTimeout: 1000, uniqueKey: "testTtl" }

        jobs.submit({ job: { "mock.testJob": { file, timeout: 1000, data: "ttl1" } } }, opts);
        jobs.submit({ job: { "mock.testJob": { file, timeout: 1000, data: "ttl2" } } }, opts);

        await lib.sleep(4000)

        const data = lib.readFileSync(file, { list: "\n" });
        assert.match(data[0], /ttl/);
        assert.match(data[1], /ttl/);
        const diff = lib.toNumber(data.at(-1)) - lib.toNumber(data[0])

        assert.ok(diff >= 1000, `${diff}, ${data}`)

    });

    await it("retry after visibilityTimeout", { skip }, async () => {
        const file = app.tmpDir + "/job6.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName, visibilityTimeout: 1000, uniqueKey: "testRetry" }

        jobs.submit({ job: { "mock.testJob": { file, err: { status: 600 }, err_expires: Date.now() + 1000, data: "retry" } } }, opts);
        await lib.sleep(1000)

        let data = lib.readFileSync(file);
        assert.match(data, /retry/);

        await lib.sleep(2000)

        data = lib.readFileSync(file, { list: "\n" });
        assert.match(data[0], /retry/);
        assert.match(data[1], /retry/);

        const diff = lib.toNumber(data.at(-1)) - lib.toNumber(data[0])

        assert.ok(diff >= 1000, `${diff}, ${data}`)

    });

    await it("check noWait", { skip }, async () => {
        var file = app.tmpDir + "/job7.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName, noWait: 1 };

        await jobs.asubmit({ job: { "mock.testJob": { file, err: { status: 600 }, err_expires: Date.now() + 300, data: "noWait" } } }, opts);
        await lib.sleep(2000)

        const data = lib.readFileSync(file).split("\n");
        assert.match(data[0], /noWait/);
        assert.match(data[1], /^$/);
    });

    await it("check endTime", { skip }, async () => {
        var file = app.tmpDir + "/job8.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const opts = { queueName, endTime: Date.now() - 100 };

        await jobs.asubmit({ job: { "mock.testJob": { file, data: "endTime" } } }, opts);
        await lib.sleep(500)

        const data = lib.readFileSync(file);
        assert.strictEqual(data, "");

    });

    await it("check startTime", { skip }, async () => {
        var file = app.tmpDir + "/job9.test";
        lib.unlinkSync(file);
        await lib.sleep(50)

        const now = Date.now();
        const opts = { queueName, startTime: now + 1500 };

        await jobs.asubmit({ job: { "mock.testJob": { file, data: "startTime" } } }, opts);
        await lib.sleep(2500)

        const data = lib.readFileSync(file);
        assert.match(data, /startTime/);

        const diff = lib.toNumber(data) - now;

        assert.ok(diff >= 1500, `${diff}, ${data}`)

    });

});


