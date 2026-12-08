
/**
 * To test different caches:
 *
 * Default is local cache.
 *
 * Worker: `BKJS_ROLES=redis node --test tests/limiter.test.js`
 *
 * Redis: `BKJS_ROLES=worker node --test tests/limiter.test.js`
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { lib, cache } = require("../");
const { astart, astop, startPrimary } = require("./utils");

const roles = process.env.BKJS_ROLES || "local";
const cacheName = lib.split(roles).at(-1);

if (lib.isPrimary && cacheName === "worker") {

    return startPrimary(roles);
}

describe("Limiter tests", async () => {

    const opts = {
        cacheName,
        name: `test${cacheName == "worker" ? process.pid : ""}`,
        rate: 1,
        max: 1,
        interval: 100,
        pace: 5,
        count: 5,
        delays: 4,
    };

    before(async () => {
        await astart({ roles });
    });

    after(async () => {
        await astop();
    });

    await it("should delay the pace", async () => (
        new Promise((resolve, reject) => {
            var list = [], delays = 0;
            for (let i = 0; i < opts.count; i++) list.push(i);

            lib.forEachSeries(list, (i, next2) => {
                lib.doWhilst(
                  function(next3) {
                      cache.limiter(opts, (delay) => {
                          opts.delay = delay;
                          setTimeout(next3, delay);
                      });
                  },
                  function() {
                      if (opts.delay) delays++;
                      return opts.delay;
                  },
                  function() {
                      setTimeout(next2, opts.pace);
                  });
            }, () => {
                assert.strictEqual(delays, opts.delays);
                resolve();
            });
        })
    ));

    await it("should wait and continue", async () => {
        opts.retry = 2;
        await cache.alimiter(opts);
        const { delay } = await cache.acheckLimiter(opts);
        assert.ok(!delay && opts._retries == 2);
    });

    await it("should fail after first run", async () => (
        new Promise((resolve, reject) => {
            opts.retry = 1;
            delete opts._retries;
            cache.limiter(opts, (delay, info) => {
                cache.checkLimiter(opts, (delay, info) => {
                    assert.ok(delay && opts._retries == 1);
                    resolve();
                });
            });
        })
    ));

});
