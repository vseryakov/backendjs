
const { describe, it, before, after } = require('node:test');
const {  api, lib } = require("../");
const { astart, astop, acheckAccess } = require("./utils");


const secret = lib.uuid();

describe('API limiter tests', async () => {

    before(async () => {
        await astart({ api: 1, roles: process.env.BKJS_ROLES || "limiter" })

        api.app.all("/api/*", (context) => { context.send(200, "ok") })

        api.app.all("/session/*", (context) => { context.send(200, "ok") })

        api.app.use("#0", "/api/user/1", (context, next) => { context.user = { id: 1, name: "test" }; next() })
    });

    it("checks limiter endpoints", async () => {

        const context = {};
        await api.users.acreateSession(context, { id: 1, secret }, { nocookie: true, age: 60000 });
        const token = context.session?.value;

        const config = [
            { get: "/" },
            { get: "/api/1" },
            { get: "/api/2" },
            { url: "/api/3" },
            { url: "/api/user/1" },
            { url: "/api/user/2" },
            { url: "/api/user/1", status: 429 },
            { url: "/api/4" },
            { url: "/api/5" },
            { url: "/api/6" },
            { url: "/api/7" },
            { get: "/api/8", status: 429 },
            { url: "/api/9", status: 429, streaming: 1, postdata: { timeout: 1 }, delay: 500 },
            { get: "/api/user/1", delay: 500 },
            { url: "/api/user/1" },
            { url: "/api/user/2" },
            { url: "/api/user/1", status: 429 },
            { url: "/session/1", user: token },
            { url: "/session/2" },
            { url: "/session/1", status: 429, user: token },
            { put: "/session/2" },
            { put: "/session/2" },
            { put: "/session/2" },
        ];

        await acheckAccess({ config });
    });

    after(async () => {
        await astop()
    })
})

