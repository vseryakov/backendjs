/*
 * Interactive Google SSO test against the real provider using a localhost callback.
 *
 * Google OAuth client (Web application) must have the redirect URI:
 *   http://localhost:8999/sso/callback/google
 *
 * Config:
 *     put into bkjs.conf.local
 *
 * [roles=google]
 * middleware-sso-providers-google = {"client_id":"xxx","client_secret":"yyy"}
 *
 * Run:
 *
 * BKJS_ROLES=google node --test tests/sso-google.js
 *
 * Then sign in in the opened browser (Chrome/Firefox, Safari rejects Secure cookies on http://localhost).
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { astart, astop } = require("./utils");
const { api, lib, middleware } = require("../");

let skip;
const sso = middleware.sso;

const redirecting = `
    <head>
    <meta http-equiv="refresh" content="1; url=/app/1">
    </head>
    <body>Redirecting...
    </body>
`;

describe("SSO Google localhost", async () => {

    let done;
    const loggedIn = new Promise(resolve => { done = resolve });

    before(async () => {
        await astart({ api: 1, roles: process.env.BKJS_ROLES + ",users,sqlite,sso" });

        if (!sso.providers.google.client_secret) skip = 1;

        api.app.get("/sso", (context) => {
            context.send(200, redirecting, "text/html");
        });

        api.app.get("/app/1", (context) => {
            setTimeout(done, 1000, context.user);
            context.send(200, "Signed in as " + context.user?.name + ", you can close this window");
        });
    });

    after(async () => {
        await astop();
    });

    it("redirects to Google with PKCE and nonce", async () => {
        if (skip) return;

        const provider = await sso.resolve("google");
        assert.ok(provider);

        const { request, status, data } = await lib.afetch({ url: `http://localhost:${api.port}/sso/login/google`, noredirects: 1 });
        assert.equal(status, 302, data);

        const url = new URL(request.resheaders.location);
        assert.equal(url.origin + url.pathname, provider.authorization_endpoint);
        assert.equal(url.searchParams.get("client_id"), sso.providers.google.client_id);
        assert.equal(url.searchParams.get("redirect_uri"), `http://localhost:${api.port}/sso/callback/google`);
        assert.equal(url.searchParams.get("scope"), "openid email profile");
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");
        assert.match(url.searchParams.get("nonce"), /^[A-Za-z0-9_-]{43}$/);
    });

    it("completes the login in the browser", async () => {
        if (skip) return;

        const url = `http://localhost:${api.port}/sso/login/google?return=/sso`;
        console.log("Open in the browser to sign in:", url);
        spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" }).on("error", lib.noop);

        const _user = await loggedIn;
        assert.match(_user?.login, /^sso:[0-9a-f]{64}$/);
        assert.ok(_user.id);

        const { user } = await api.users.aget({ login: user.login });
        assert.equal(user?.id, _user.id);
        console.log("Logged in:", user.login, user.name);
    });
});
