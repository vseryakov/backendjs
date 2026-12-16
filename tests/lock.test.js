/**
 * To test different lock caches:
 *
 * Default is local
 *
 * BKJS_ROLES=redis node --test tests/lock.test.js
 *
 * BKJS_ROLES=worker node --test tests/lock.test.js
 *
 * BKJS_ROLES=sqlite,dbcache node --test tests/lock.test.js
 *
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { cache, lib } = require("../");
const { astart, astop, startPrimary } = require("./utils");

const roles = process.env.BKJS_ROLES || "local";
const cacheName = lib.split(roles).at(-1);

if (lib.isPrimary && cacheName === "worker") {

    return startPrimary(roles);
}

describe("Cache locks", async () => {

    var opts = { cacheName };

    before(async () => {
        await astart({ roles })
    });


    after(async () => {
        await astop()
    });

    await it("basic locks", async () => {

        await cache.aunlock("TEST", opts);

        let rc = await cache.alock("TEST", opts);
        assert.strictEqual(rc.locked, true);

        rc = await cache.alock("TEST", opts);
        assert.strictEqual(rc.locked, false);

        rc = await cache.alock("TEST", { set: 1, cacheName });
        assert.strictEqual(rc.locked, true);

        await cache.aunlock("TEST", opts);


        rc = await cache.alock("TEST", { ttl: 200, cacheName });
        assert.strictEqual(rc.locked, true);

        rc = await cache.alock("TEST", opts);
        assert.strictEqual(rc.locked, false);

        await lib.sleep(200);

        rc = await cache.alock("TEST", opts);
        assert.strictEqual(rc.locked, true);

    });
});
