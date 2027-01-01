const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { astart } = require("./utils");
const { api, app, db, lib, middleware } = require("../");

const oauth2 = middleware.oauth2;
const roles = process.env.BKJS_ROLES || "oauth2,sqlite";
const skip = !process.env.BLKJS_OAUTH2;

const CLIENT_ID = "test";
const CLIENT_SECRETS = [lib.uuid(), lib.uuid()];
const LOGIN = "test";
const NAME = "Test User";
const PASSWORD = "test";

async function fetch(url, options = {})
{
    if (url[0] === "/") url = "http://127.0.0.1:" + api.port + url;
    return lib.afetch({ url, noredirects: 1, ...options });
}

function authorization(verifier = randomBytes(32).toString("base64url"))
{
    return {
        client_id: CLIENT_ID,
        redirect_uri: oauth2.redirect.href,
        response_type: "code",
        state: lib.random(),
        scope: "openid profile email",
        nonce: lib.random(),
        code_challenge: lib.hash(verifier, "sha256", "base64url"),
        code_challenge_method: "S256",
    };
}

function authorizeRequest(params)
{
    return fetch("/oauth2/authorize", {
        method: "POST",
        formdata: { login: LOGIN, secret: PASSWORD, ...params },
    });
}

async function grant(params = {})
{
    const verifier = randomBytes(32).toString("base64url");
    const request = { ...authorization(verifier), ...params };
    const { status, resheaders } = await authorizeRequest(request);
    assert.equal(status, 303);
    const location = new URL(resheaders.location);
    const code = location.searchParams.get("code");
    assert.ok(code);
    assert.equal(location.origin + location.pathname, oauth2.redirect.href);
    assert.equal(location.searchParams.get("state"), request.state);
    assert.equal(location.searchParams.get("iss"), oauth2.issuer.href);
    return {
        grant_type: "authorization_code",
        code,
        redirect_uri: oauth2.redirect.href,
        client_id: CLIENT_ID,
        code_verifier: verifier
    };
}

function tokenRequest(formdata, options)
{
    return fetch("/oauth2/token", { method: "POST", formdata, ...options });
}

function userinfoRequest(token)
{
    return fetch("/oauth2/userinfo", { headers: { authorization: `Bearer ${token}` } });
}

function checkError(response, status, error)
{
    assert.equal(response.status, status);
    assert.equal(response.obj.error, error);
}

function checkRedirect(response, error, state)
{
    assert.ok([302, 303].includes(response.status), `wrong status, must be 302,303 got ${response.status}`);
    const location = new URL(response.resheaders.location);
    assert.equal(location.origin + location.pathname, oauth2.redirect.href);
    assert.equal(location.searchParams.get("error"), error);
    assert.equal(location.searchParams.get("code"), null);
    assert.equal(location.searchParams.get("iss"), oauth2.issuer.href);
    if (state !== undefined) assert.equal(location.searchParams.get("state"), state);
}

function checkForm(response, message)
{
    assert.equal(response.status, 401);
    assert.ok(response.data.includes("<form"));
    assert.ok(response.data.includes(message));
}

async function session()
{
    const { resheaders } = await authorizeRequest(authorization());
    return [resheaders["set-cookie"]].flat()[0].split(";")[0];
}

async function verifyIdToken(token)
{
    const { status, obj } = await fetch("/oauth2/jwks");
    assert.equal(status, 200);
    const { payload, err } = await lib.JWT.verify(token, obj.keys[0], { alg: oauth2.alg, iss: oauth2.issuer.href, aud: CLIENT_ID });
    assert.ifError(err);
    return payload;
}

describe("oauth2 middleware tests", { skip }, () => {
    before(async () => {

        require("node:fs").writeFileSync("var/oauth2-keys.json",
             JSON.stringify([await lib.JWT.createKeyPair("ES384", "k1"),
                             await lib.JWT.createKeyPair("ES384", "k2")]));

        await astart({ api: 1, roles });

        await db.aupdate("bk_user", { login: CLIENT_ID, oauth2_secret: CLIENT_SECRETS });
    });

    after(async () => {
        await app.astop();
    });

    it("returns OIDC discovery document", async () => {
        const { status, obj } = await fetch("/oauth2/.well-known/openid-configuration");
        assert.equal(status, 200);
        assert.equal(obj.issuer, oauth2.issuer.href);
        assert.equal(obj.authorization_endpoint, oauth2.issuer.href + "/authorize");
        assert.equal(obj.token_endpoint, oauth2.issuer.href + "/token");
        assert.equal(obj.userinfo_endpoint, oauth2.issuer.href + "/userinfo");
        assert.equal(obj.jwks_uri, oauth2.issuer.href + "/jwks");
        assert.ok(obj.scopes_supported.includes("openid"));
        assert.ok(obj.code_challenge_methods_supported.includes("S256"));
        assert.deepEqual(obj.token_endpoint_auth_methods_supported, ["none", "client_secret_basic", "client_secret_post"]);
    });

    it("returns JWKS discovery with public key", async () => {
        const { status, obj } = await fetch("/oauth2/jwks");
        assert.equal(status, 200);
        assert.ok(Array.isArray(obj.keys));
        assert.equal(obj.keys.length, 2);
        const key = obj.keys[0];
        assert.equal(key.kid, oauth2.kid);
        assert.equal(key.use, "sig");
        assert.ok(key.x && key.y && key.kid);
        assert.equal(key.d, undefined);
    });

    it("client credentials grant supports Basic auth", async () => {
        const { status, obj } = await tokenRequest({ grant_type: "client_credentials" }, { user: CLIENT_ID, password: CLIENT_SECRETS[0] });
        assert.equal(status, 200);
        assert.ok(obj.access_token);
    });

    it("client credentials grant failed Basic auth", async () => {
        const res = await tokenRequest({ grant_type: "client_credentials" }, { user: CLIENT_ID, password: "wrong" });
        checkError(res, 401, "invalid_grant");
        assert.ok(res.resheaders?.["www-authenticate"]?.startsWith("Basic"));
        assert.equal(res.resheaders?.["cache-control"], "no-store");
    });

    it("authorize returns login form", async () => {
        const request = authorization();
        const { status, data, resheaders } = await fetch("/oauth2/authorize?" + new URLSearchParams(request));
        assert.equal(status, 200);
        assert.equal(resheaders["x-frame-options"], "DENY");
        assert.equal(resheaders["cache-control"], "no-store");
        assert.ok(resheaders["content-security-policy"].includes("frame-ancestors 'none'"));
        assert.ok(data.includes("<form"));
        assert.ok(data.includes('name="login"'));
        assert.ok(data.includes('name="secret"'));
        assert.ok(data.includes(`value="${CLIENT_ID}"`));
        assert.ok(data.includes(`value="${request.code_challenge}"`));
    });

    for (const [name, params] of [
        ["missing client ID", { client_id: undefined }],
        ["missing redirect URI", { redirect_uri: undefined }],
        ["wrong client ID", { client_id: "other-client" }],
        ["relative redirect URI", { redirect_uri: "/callback" }],
        ["unregistered redirect URI", { redirect_uri: "https://other.example/callback" }],
    ]) {
        it(`authorize rejects ${name} without redirect`, async () => {
            const request = { ...authorization(), ...params };
            for (const p in request) if (request[p] === undefined) delete request[p];
            checkError(await fetch("/oauth2/authorize?" + new URLSearchParams(request)), 400, "invalid_request");
            checkError(await authorizeRequest(request), 400, "invalid_request");
        });
    }

    for (const [name, params, error] of [
        ["missing response_type", { response_type: undefined }, "unsupported_response_type"],
        ["missing state", { state: undefined }, "invalid_request"],
        ["long state", { state: "x".repeat(1025) }, "invalid_request"],
        ["long nonce", { nonce: "x".repeat(1025) }, "invalid_request"],
        ["unsupported response_type", { response_type: "token" }, "unsupported_response_type"],
        ["plain PKCE", { code_challenge_method: "plain" }, "invalid_request"],
        ["unknown PKCE method", { code_challenge_method: "unknown" }, "invalid_request"],
        ["missing PKCE method", { code_challenge_method: "" }, "invalid_request"],
        ["missing PKCE challenge", { code_challenge: "" }, "invalid_request"],
        ["malformed PKCE challenge", { code_challenge: "short" }, "invalid_request"],
        ["missing openid scope", { scope: "profile email" }, "invalid_scope"],
        ["unknown scope", { scope: "openid admin" }, "invalid_scope"],
        ["prompt none with login", { prompt: "none login" }, "invalid_request"],
    ]) {
        it(`authorize redirects ${name} to the client`, async () => {
            const request = { ...authorization(), ...params };
            for (const p in request) if (request[p] === undefined) delete request[p];
            const state = request.state?.length <= 1024 ? request.state : null;
            checkRedirect(await fetch("/oauth2/authorize?" + new URLSearchParams(request)), error, state);
            checkRedirect(await authorizeRequest(request), error, state);
        });
    }

    it("authorize honors prompt and max_age", async () => {
        const cookie = await session();
        const get = (params, headers) => fetch("/oauth2/authorize?" + new URLSearchParams({ ...authorization(), ...params }), { headers });

        const none = await get({ prompt: "none" }, { cookie });
        assert.equal(none.status, 302);
        assert.ok(new URL(none.resheaders.location).searchParams.get("code"));
        checkRedirect(await get({ prompt: "none" }), "login_required");

        for (const params of [{ prompt: "login" }, { max_age: 0 }]) {
            const res = await get(params, { cookie });
            assert.equal(res.status, 200);
            assert.ok(res.data.includes("<form"));
        }
        const fresh = await get({ max_age: 3600 }, { cookie });
        assert.equal(fresh.status, 302);
        assert.ok(new URL(fresh.resheaders.location).searchParams.get("code"));
    });

    it("rejects cross-origin login and logout forms", async () => {
        for (const path of ["/oauth2/authorize", "/oauth2/logout"]) {
            checkError(await fetch(path, { method: "POST", headers: { origin: "https://other.example" } }), 403, "access_denied");
        }
    });

    it("login fails with invalid credentials", async () => {
        const res = await authorizeRequest({ ...authorization(), secret: "wrongpassword" });
        checkForm(res, api.users.errInvalidLogin);
        assert.ok(res.data.includes(`value="${LOGIN}"`));
    });

    it("login rejects expired accounts", async () => {
        const { err } = await api.users.aupdate({ login: LOGIN, expire_time: Date.now() - 1000 });
        assert.ifError(err);
        try {
            checkForm(await authorizeRequest(authorization()), api.users.errInvalidSession);
        } finally {
            const { err } = await api.users.aupdate({ login: LOGIN, expire_time: 0 });
            assert.ifError(err);
        }
    });

    it("login succeeds and redirects with code", async () => {
        await grant({ state: "state + & =" });
    });

    it("full form-urlencoded authorization code flow with PKCE", async () => {
        const nonce = lib.random();
        const request = await grant({ nonce });
        const start = lib.now();
        const { status, obj: tokens } = await tokenRequest(request);
        assert.equal(status, 200);
        assert.ok(tokens.access_token && tokens.id_token);
        assert.equal(tokens.token_type, "Bearer");
        assert.equal(tokens.expires_in, oauth2.tokenAge);

        const payload = await verifyIdToken(tokens.id_token);
        assert.equal(payload.iss, oauth2.issuer.href);
        assert.equal(payload.aud, CLIENT_ID);
        assert.equal(payload.nonce, nonce);
        assert.equal(payload.name, NAME);
        assert.equal(payload.email, LOGIN);
        assert.ok(payload.iat >= start && payload.iat <= lib.now());
        assert.equal(payload.exp, payload.iat + tokens.expires_in);
        assert.ok(payload.auth_time >= start - 1 && payload.auth_time <= payload.iat);

        const info = await userinfoRequest(tokens.access_token);
        assert.equal(info.status, 200);
        assert.ok(info.obj.sub);
        assert.equal(info.obj.sub, payload.sub);
        assert.equal(info.obj.name, NAME);
        assert.equal(info.obj.email, LOGIN);
    });

    it("reuses the browser session and revokes access on logout", async () => {
        const cookie = await session();
        const verifier = randomBytes(32).toString("base64url");
        const res = await fetch("/oauth2/authorize?" + new URLSearchParams(authorization(verifier)), { headers: { cookie } });
        assert.equal(res.status, 302);
        const code = new URL(res.resheaders.location).searchParams.get("code");
        const { status, obj } = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: oauth2.redirect.href,
            client_id: CLIENT_ID, code_verifier: verifier });
        assert.equal(status, 200);
        assert.equal((await userinfoRequest(obj.access_token)).status, 200);
        checkError(await userinfoRequest(obj.id_token), 401, "invalid_token");
        assert.equal((await fetch("/oauth2/logout", { method: "POST", headers: { cookie } })).status, 200);
        checkError(await userinfoRequest(obj.access_token), 401, "invalid_token");
    });

    it("uses reloaded keys and honors previous public keys", async () => {
        const { obj } = await tokenRequest(await grant());
        oauth2.kid = "next";
        oauth2.keys.next = await lib.JWT.createKeyPair(oauth2.alg);
        const current = await tokenRequest(await grant());
        const jwks = await fetch("/oauth2/jwks");
        const verified = await lib.JWT.verify(current.obj.id_token, jwks.obj.keys, { alg: oauth2.alg });
        assert.ifError(verified.err);
        assert.equal(verified.header.kid, "next");
        assert.equal((await userinfoRequest(obj.access_token)).status, 200);
        delete oauth2.keys.test;
        checkError(await userinfoRequest(obj.access_token), 401, "invalid_token");
    });

    function refresh(refresh_token, params = {})
    {
        return tokenRequest({ grant_type: "refresh_token", refresh_token, client_id: CLIENT_ID, ...params });
    }

    it("refresh token rotates and issues new tokens", async () => {
        const { status, obj } = await tokenRequest(await grant());
        assert.equal(status, 200);
        assert.ok(obj.refresh_token);
        assert.equal(obj.scope, "openid profile email");

        const next = await refresh(obj.refresh_token);
        assert.equal(next.status, 200);
        assert.ok(next.obj.access_token && next.obj.id_token && next.obj.refresh_token);
        assert.notEqual(next.obj.refresh_token, obj.refresh_token);
        const payload = await verifyIdToken(next.obj.id_token);
        const first = await verifyIdToken(obj.id_token);
        assert.equal(payload.sub, first.sub);
        assert.equal(payload.auth_time, first.auth_time);
        assert.equal(payload.nonce, undefined);
        assert.equal((await userinfoRequest(next.obj.access_token)).status, 200);
        assert.equal((await refresh(next.obj.refresh_token)).status, 200);
    });

    it("refresh token can expire before the session", async (t) => {
        const age = oauth2.refreshAge;
        t.after(() => { oauth2.refreshAge = age });
        oauth2.refreshAge = 60;
        const { obj } = await tokenRequest(await grant());
        const later = Date.now() + 61000;
        t.mock.method(Date, "now", () => later);
        checkError(await refresh(obj.refresh_token), 400, "invalid_grant");
        assert.equal((await userinfoRequest(obj.access_token)).status, 200);
    });

    it("refresh token reuse revokes the session", async () => {
        const { obj } = await tokenRequest(await grant());
        const next = await refresh(obj.refresh_token);
        assert.equal(next.status, 200);
        checkError(await refresh(obj.refresh_token), 400, "invalid_grant");
        checkError(await userinfoRequest(next.obj.access_token), 401, "invalid_token");
        checkError(await refresh(next.obj.refresh_token), 400, "invalid_grant");
    });

    it("refresh token can narrow but not widen scope", async () => {
        const { obj } = await tokenRequest(await grant({ scope: "openid profile" }));
        const narrow = await refresh(obj.refresh_token, { scope: "openid" });
        assert.equal(narrow.status, 200);
        assert.equal(narrow.obj.scope, "openid");
        assert.equal((await userinfoRequest(narrow.obj.access_token)).obj.name, undefined);
        const full = await refresh(narrow.obj.refresh_token);
        assert.equal(full.obj.scope, "openid profile");
        assert.equal((await userinfoRequest(full.obj.access_token)).obj.name, NAME);
        checkError(await refresh(full.obj.refresh_token, { scope: "openid email" }), 400, "invalid_scope");
    });

    it("refresh token is rejected after logout", async () => {
        const cookie = await session();
        const verifier = randomBytes(32).toString("base64url");
        const res = await fetch("/oauth2/authorize?" + new URLSearchParams(authorization(verifier)), { headers: { cookie } });
        const code = new URL(res.resheaders.location).searchParams.get("code");
        const { obj } = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: oauth2.redirect.href,
            client_id: CLIENT_ID, code_verifier: verifier });
        assert.ok(obj.refresh_token);
        assert.equal((await fetch("/oauth2/logout", { method: "POST", headers: { cookie } })).status, 200);
        checkError(await refresh(obj.refresh_token), 400, "invalid_grant");
    });

    it("refresh token rejects invalid requests", async () => {
        const request = await grant();
        const { obj } = await tokenRequest(request);
        checkError(await refresh(obj.refresh_token, { client_id: "other-client" }), 401, "invalid_client");
        checkError(await refresh("invalid-token"), 400, "invalid_grant");
        checkError(await refresh(""), 400, "invalid_grant");
        checkError(await tokenRequest({ ...request, code: obj.refresh_token }), 400, "invalid_grant");
        assert.equal((await refresh(obj.refresh_token)).status, 200);
    });

    it("allows only one concurrent refresh", async (t) => {
        const { obj } = await tokenRequest(await grant());
        const snapshot = await api.users.aget(LOGIN);
        t.mock.method(api.users, "aget", async () => snapshot);
        const results = await Promise.all([refresh(obj.refresh_token), refresh(obj.refresh_token)]);
        assert.deepEqual(results.map(x => x.status).sort(), [200, 400]);
    });

    it("token endpoint rejects invalid code", async () => {
        checkError(await tokenRequest({ grant_type: "authorization_code", code: "invalid-code", redirect_uri: oauth2.redirect.href,
                                    client_id: CLIENT_ID }), 400, "invalid_grant");
    });

    it("token endpoint rejects invalid grant_type", async () => {
        checkError(await tokenRequest({ grant_type: "password", client_id: CLIENT_ID }),
                   400, "unsupported_grant_type");
    });

    for (const [name, params] of [
        ["wrong client ID", { client_id: "other-client" }],
        ["wrong client secret", { client_secret: "wrong" }],
        ["missing client ID", { client_id: "" }],
        ["missing client secret", { client_secret: "" }],
    ]) {
        it(`token endpoint rejects ${name}`, async () => {
            checkError(await tokenRequest({ ...await grant(), ...params }), 401, "invalid_client");
        });
    }

    for (const [name, params] of [
        ["mismatched redirect URI", { redirect_uri: oauth2.redirect.href + "/other" }],
        ["missing redirect URI", { redirect_uri: "" }],
        ["wrong code_verifier", { code_verifier: randomBytes(32).toString("base64url") }],
        ["missing code_verifier", { code_verifier: "" }],
        ["short code_verifier", { code_verifier: "abc" }],
        ["invalid code_verifier characters", { code_verifier: "/".repeat(43) }],
    ]) {
        it(`token endpoint rejects ${name}`, async () => {
            checkError(await tokenRequest({ ...await grant(), ...params }), 400, "invalid_grant");
        });
    }

    it("authorization code reuse revokes issued tokens", async () => {
        const request = await grant();
        const { status, obj } = await tokenRequest(request);
        assert.equal(status, 200);
        assert.equal((await userinfoRequest(obj.access_token)).status, 200);
        checkError(await tokenRequest(request), 400, "invalid_grant");
        checkError(await userinfoRequest(obj.access_token), 401, "invalid_token");
        checkError(await tokenRequest(request), 400, "invalid_grant");
        const { user } = await api.users.aget(LOGIN);
        assert.ok(!user.oauth2_codes?.some(x => x.includes(lib.hash(request.code, "sha256", "hex"))));
    });

    it("token endpoint rejects expired codes", async () => {
        const age = oauth2.codeAge;
        oauth2.codeAge = -1;
        const request = await grant().finally(() => { oauth2.codeAge = age });
        checkError(await tokenRequest(request), 400, "invalid_grant");
    });

    it("accepts JSON login and token requests", async () => {
        const verifier = randomBytes(32).toString("base64url");
        const { status, resheaders } = await fetch("/oauth2/authorize", {
            method: "POST", body: { ...authorization(verifier), login: LOGIN, secret: PASSWORD },
        });
        assert.equal(status, 303);
        const code = new URL(resheaders.location).searchParams.get("code");
        const tokens = await fetch("/oauth2/token", {
            method: "POST",
            body: { grant_type: "authorization_code", code, redirect_uri: oauth2.redirect.href,
                    client_id: CLIENT_ID, code_verifier: verifier },
        });
        assert.equal(tokens.status, 200);
        assert.ok(tokens.obj.access_token && tokens.obj.id_token);
    });

    it("userinfo rejects missing token", async () => {
        const res = await fetch("/oauth2/userinfo");
        checkError(res, 401, "invalid_token");
        assert.equal(res.resheaders["www-authenticate"], "Bearer");
    });

    it("userinfo rejects invalid token", async () => {
        const res = await userinfoRequest("invalid-token");
        checkError(res, 401, "invalid_token");
        assert.equal(res.resheaders["www-authenticate"], 'Bearer error="invalid_token"');
    });

    it("userinfo rejects expired tokens", async () => {
        const age = oauth2.tokenAge;
        oauth2.tokenAge = -1;
        const { status, obj } = await tokenRequest(await grant()).finally(() => { oauth2.tokenAge = age });
        assert.equal(status, 200);
        checkError(await userinfoRequest(obj.access_token), 401, "invalid_token");
    });

    it("ID token omits profile and email claims for openid alone", async () => {
        const { status, obj } = await tokenRequest(await grant({ scope: "openid" }));
        assert.equal(status, 200);
        const payload = await verifyIdToken(obj.id_token);
        assert.equal(payload.name, undefined);
        assert.equal(payload.email, undefined);
    });

    for (const scope of ["openid", "openid profile", "openid email"]) {
        it(`userinfo respects scope: ${scope}`, async () => {
            const { status, obj } = await tokenRequest(await grant({ scope }));
            assert.equal(status, 200);
            const info = await userinfoRequest(obj.access_token);
            assert.equal(info.status, 200);
            assert.ok(info.obj.sub);
            assert.equal(info.obj.name, scope === "openid profile" ? NAME : undefined);
            assert.equal(info.obj.email, scope === "openid email" ? LOGIN : undefined);
        });
    }
});
