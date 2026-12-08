
/**
 * To test different queues (Sqlite is default):
 *
 * Redis: `BKJS_ROLES=redis,events,redis-events node --test tests/events.test.js`
 *
 * NATS: `BKJS_ROLES=redis,events,nats-events --test tests/events.test.js`
 *
 * SQS: `BKJS_ROLES=redis,events,sqs-events --test tests/events.test.js`
 *
 * DB Sqlite: `BKJS_ROLES=sqlite,events,db-events node --test tests/events.test.js`
 *
 * DB Postgres: `BKJS_ROLES=postgres,events,db-events node --test tests/events.test.js`
 *
 */

const cluster = require("node:cluster");
const { app, lib, events, logger, queue } = require("../");
const { astart, astop, testEvent } = require("./utils");

const roles = process.env.BKJS_ROLES || "sqlite,events,db-events";

events.testEvent = testEvent;

if (cluster.isWorker) {
    return app.start({ roles, config: __dirname + "/bkjs.conf" });
}

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

describe("Events tests", async () => {


    before(async () => {
        await astart({ roles })

        if (process.env.BKJS_PURGE) {
            await queue.apurge(events.workerQueue[0]);
            await lib.sleep(1000)
        }
    });

    after(async () => {
        await astop();
    });


    await it("put events", async () => {
        var file = app.tmpDir + "/event1.test";
        lib.unlinkSync(file);

        await events.aputEvent("TEST", { file, data: "test" });
        await events.aputEvent("SUBJECT1", { file, data: "subject1" });
        await lib.sleep(500)

        const data = lib.readFileSync(file).split("\n");
        logger.info("events", "DATA:", data);

        if (roles.includes("sqs")) {
            assert.equal(data.filter(x => /# test$| subject1$/.test(x)).length, 2);
        } else {
            assert.equal(data.filter(x => /# test$|subject1#.+subject1$/.test(x)).length, 2);
        }
    });

    await it("group events", async () => {
        var file = app.tmpDir + "/event2.test";
        lib.unlinkSync(file);

        await events.aputEvent("SUBJECT1", { file, data: "subject1" });
        await events.aputEvent("SUBJECT2", { file, data: "subject2" });
        await events.aputEvent("SUBJECT1", { file, data: "subject12" });
        await lib.sleep(500)

        const data = lib.readFileSync(file).split("\n");
        logger.info("events", "DATA:", data);

        if (roles.includes("nats")) {
            assert.equal(data.filter(x => /subject2#group2/.test(x)).length, 1);
            assert.equal(data.filter(x => /subject1#group1/.test(x)).length, 2);
        } else {
            assert.equal(data.filter(x => /# subject1| subject2$| subject12$/.test(x)).length, 3);
        }

    });


});

