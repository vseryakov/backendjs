const { describe, it } = require('node:test');
const { api, app, lib } = require("../");

// Benchmark that exercises the multi-role code path in api.acl with deep request
// paths. Each user carries several roles, so isAllowed/isDenied loop over all of
// them; this is where resolving the path match once (instead of once per role) pays off.
describe("ACL complex benchmark", async () => {

    var argv = [
        // Deep routes at increasing depth
        "-api-acl-add-*-d1", "/a",
        "-api-acl-add-*-d2", "/a/b",
        "-api-acl-add-*-d3", "/a/b/c",
        "-api-acl-add-*-d4", "/a/b/c/d",
        "-api-acl-add-*-d5", "/a/b/c/d/e",
        // Authenticated fallback used by the isMatched("*") last-resort check
        "-api-acl-add-*-*", "/*",

        // One allow list per role, each pointing at a different depth
        "-api-acl-allow-admin", "d5",
        "-api-acl-allow-manager", "d4",
        "-api-acl-allow-editor", "d3",
        "-api-acl-allow-user", "d2",
        "-api-acl-allow-guest", "d1",

        // Deny lists so isDenied also iterates the roles
        "-api-acl-deny-admin", "d5x",
        "-api-acl-deny-manager", "d4x",
        "-api-acl-deny-editor", "d3x",
        "-api-acl-deny-user", "d2x",
        "-api-acl-deny-guest", "d1x",
    ];

    // Every check uses all five roles. The path match is resolved for each role in the
    // original code; deep paths make each resolution cost more, widening the gap.
    var checks = [
        { path: "/a/b/c/d/e", roles: "admin, manager, editor, user, guest" },
        { path: "/a/b/c/d", roles: "admin, manager, editor, user, guest" },
        { path: "/a/b/c", roles: "admin, manager, editor, user, guest" },
        { path: "/a/b", roles: "admin, manager, editor, user, guest" },
        { path: "/a", roles: "admin, manager, editor, user, guest" },
        { path: "/none/a/b/c/d", roles: "admin, manager, editor, user, guest" },
        { path: "/a/none/b/c/d", roles: "admin, manager, editor, user, guest" },
        { path: "/a/b/none/c/d", roles: "admin, manager, editor, user, guest" },
    ];

    api.acl.reset();
    app.parseArgs(argv);
    const context = { user: {} };

    await it("multi-role deep-path benchmark", () => {
        const started = Date.now();
        const runs = lib.toNumber(process.env.BENCH_ACLS);

        for (let i = 0; i <= runs; i++) {
            for (const check of checks) {
                context.method = "GET";
                context.user.id = "bench";
                context.user.roles = lib.split(check.roles);
                context.path = check.path;
                api.users.authorize(context);
            }
        }

        if (runs) console.log("elapsed:", Date.now() - started, "ms");
    });
});