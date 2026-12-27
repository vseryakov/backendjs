
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { api, app, logger, lib } = require("../");

describe("ACL tests", async () => {

    var argv = [
        "-api-acl-allow-admin", "auth, admin, manager, -userallow, -manageronly",
        "-api-acl-allow-manager", "user, -useronly, -billing",
        "-api-acl-allow-user", "user, userallow, useronly",
        "-api-acl-allow-billing", "billing",

        "-api-acl-group-managers", "admin, manager, billing",
        "-api-acl-allow-managers", "manager",

        "-api-acl-deny-manager", "useronly",

        "-api-acl-group-users", "user",
        "-api-acl-deny-users", "userdeny",

        "-api-acl-add-get-*", "/auth",

        "-api-acl-add-*-admin", "/admin,/admin/*",
        "-api-acl-add-*-manager", "/manager,/manager/*",
        "-api-acl-add-*-billing", "/manager/billing",
        "-api-acl-add-*-user", "/user,/user/*",
        "-api-acl-add-*-userallow", "/allow",
        "-api-acl-add-get,post-userdeny", "/userdeny,/user/deny",
        "-api-acl-add-*-useronly", "/useronly",
        "-api-acl-add-*-manageronly", "/manager/only",
    ];

    var checks = [
        { status: 403, path: "/system" },
        { status: 403, path: "/system", roles: "admin" },

        { status: 403, path: "/auth", method: "POST" },
        { status: 403, path: "/auth", method: "DELETE" },
        { status: 200, path: "/auth" },
        { status: 200, path: "/auth", roles: "admin" },
        { status: 200, path: "/auth", roles: "user" },

        { status: 403, path: "/admin" },
        { status: 403, path: "/admin", roles: "user" },
        { status: 403, path: "/admin", roles: "manager" },
        { status: 200, path: "/admin", roles: "admin" },

        { status: 403, path: "/allow" },
        { status: 200, path: "/allow", roles: "user" },
        { status: 403, path: "/allow", roles: "manager" },
        { status: 403, path: "/allow", roles: "admin" },

        { status: 200, path: "/user", roles: "user" },
        { status: 403, path: "/user", roles: "admin" },
        { status: 200, path: "/user", roles: "manager" },

        { status: 200, path: "/useronly", roles: "user" },
        { status: 403, path: "/useronly", roles: "manager", code: "DENY" },

        { status: 403, path: "/userdeny", roles: "manager" },
        { status: 403, path: "/userdeny", roles: "user", code: "DENY" },
        { status: 200, path: "/user/deny", roles: "user", method: "PATCH" },

        { status: 403, path: "/manager" },
        { status: 403, path: "/manager", roles: "user" },
        { status: 200, path: "/manager", roles: "manager" },
        { status: 200, path: "/manager", roles: "admin" },

        { status: 200, path: "/manager/only", roles: "manager" },
        { status: 403, path: "/manager/only", roles: "user" },
        { status: 403, path: "/manager/only", roles: "admin" },

        { status: 200, path: "/manager/billing", roles: "billing" },
        { status: 200, path: "/manager", roles: "billing" },
        { status: 403, path: "/manager/billing", roles: "manager" },

    ];

    api.acl.reset();
    app.parseArgs(argv);
    const context = { user: {} };

    await it("checks all acls", () => {

        const started = Date.now();
        const runs = lib.toNumber(process.env.BENCH_ACLS);

        for (let i = 0; i <= runs; i++) {
            for (const check of checks) {
                context.method = check.method || "GET";
                context.user.id = check.roles || "anon";
                context.user.roles = lib.split(check.roles);
                context.path = check.path;
                logger.debug("checking:", api.acl.name, check);
                const err = api.users.authorize(context);
                logger.debug("checked:", api.acl.name, err);
                assert.ok((err?.status || 200) === check.status, lib.inspect({ check, err, user: context.user }));
                if (err && check.code !== undefined) {
                    assert.ok((err.code || "") === check.code, lib.inspect({ check, err }));
                }
            }
        }

        if (runs) console.log("elapsed:", Date.now() - started, "ms");
    });
});
