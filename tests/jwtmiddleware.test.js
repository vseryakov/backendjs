const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { astart, acheckAccess } = require("./utils");
const { app, api, lib, middleware } = require("../");

const JWT = lib.JWT;
const jwt = middleware.jwt;
const users = middleware.users;

const secret = jwt.secret = lib.uuid();

const createContext = (token, type) => {
    const context = {
        auth: token ? { type: type || "Bearer", token } : undefined,
        reply: (err) => { context.err = err; return Promise.resolve(); },
        user: undefined,
        err: undefined,
    };
    return context;
};

describe("JWT middleware tests", () => {

    it('should call next when token is valid', async () => {
        const { token } = await JWT.sign({ sub: "user-1", name: "Test" }, secret, "HS256");

        let nextCalled = false;
        const context = createContext(token, "Bearer");
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, true);
        assert.equal(context.err, undefined);
        assert.equal(context.session?.sub, "user-1");
        assert.equal(context.session?.type, "jwt");
    });

    it('should reply 401 when token is invalid', async () => {
        const context = createContext("invalid.token.value", "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
        assert.equal(context.err?.message, jwt.errInvalidToken);
    });

    it('should reply 401 when token is missing', async () => {
        const context = createContext(undefined, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
    });

    it('should reply 401 when token type is not Bearer', async () => {
        const { token } = await JWT.sign({ sub: "user-1" }, secret, "HS256");
        const context = createContext(token, "Basic");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
    });

    it('should call next when token is valid with jwks from local file', async () => {
        const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
        const publicJwk = await crypto.subtle.exportKey("jwk", publicKey);
        const privateJwk = await crypto.subtle.exportKey("jwk", privateKey);
        privateJwk.alg = "ES256";
        privateJwk.kid = "test-key-2025";
        publicJwk.kid = "test-key-2025";
        const jwksPath = "/tmp/backendjs-jwt-jwks-test.json";
        await fs.writeFile(jwksPath, JSON.stringify({ keys: [publicJwk] }));

        jwt.jwks = jwksPath;
        jwt.kid = "test-key-2025";
        jwt.alg = "ES256";

        const { token } = await JWT.sign({ sub: "user-jwks-1", name: "JWKS Test" }, privateJwk, "ES256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, true);
        assert.equal(context.err, undefined);
        assert.equal(context.session?.sub, "user-jwks-1");
        assert.equal(context.session?.type, "jwt");

        jwt.jwks = undefined;
        jwt.kid = undefined;
        jwt.alg = undefined;
        await fs.unlink(jwksPath);
    });

    it('should reply 401 when token is expired', async () => {
        const expired = Date.now() - 10000;
        const { token } = await JWT.sign({ sub: "user-expired", exp: Math.floor(expired / 1000) }, secret, "HS256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
        assert.equal(context.err?.message, jwt.errInvalidToken);
    });

    it('should reply 401 when token is signed with wrong secret', async () => {
        const { token } = await JWT.sign({ sub: "user-wrong" }, 'wrong-secret', "HS256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
        assert.equal(context.err?.message, jwt.errInvalidToken);
    });

    it('should call next when token is valid with jwks containing multiple keys', async () => {
        const { publicKey: pub1, privateKey: priv1 } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
        const { publicKey: pub2 } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
        const jwk1 = await crypto.subtle.exportKey("jwk", pub1);
        const jwk2 = await crypto.subtle.exportKey("jwk", pub2);
        const privJwk1 = await crypto.subtle.exportKey("jwk", priv1);
        jwk1.kid = "key-1";
        jwk2.kid = "key-2";
        privJwk1.kid = "key-1";
        privJwk1.alg = "ES256";
        const jwksPath = "/tmp/backendjs-jwt-jwks-multi-test.json";
        await fs.writeFile(jwksPath, JSON.stringify({ keys: [jwk1, jwk2] }));

        jwt.jwks = jwksPath;
        jwt.alg = "ES256";

        const { token } = await JWT.sign({ sub: "user-multi-1" }, privJwk1, "ES256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, true);
        assert.equal(context.err, undefined);
        assert.equal(context.session?.sub, "user-multi-1");

        jwt.jwks = undefined;
        jwt.alg = undefined;
        await fs.unlink(jwksPath);
    });

    it('should use secret from test when no jwt.secret configured', async () => {
        const originalSecret = jwt.secret;
        jwt.secret = undefined;

        const { token } = await JWT.sign({ sub: "user-no-secret" }, secret, "HS256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);

        jwt.secret = originalSecret;
    });

    it('should reply 401 when jwks file is invalid', async () => {
        const jwksPath = "/tmp/backendjs-jwt-jwks-invalid-test.json";
        await fs.writeFile(jwksPath, "invalid json");

        jwt.jwks = jwksPath;
        const context = createContext("any.token", "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);

        jwt.jwks = undefined;
        await fs.unlink(jwksPath);
    });

    it('should reply 401 when token algorithm does not match configured alg', async () => {
        jwt.alg = ["RS256"];
        const { token } = await JWT.sign({ sub: "user-alg-mismatch" }, secret, "HS256");
        const context = createContext(token, "Bearer");
        let nextCalled = false;
        await jwt.handle(context, () => { nextCalled = true; });

        assert.equal(nextCalled, false);
        assert.equal(context.err?.status, 401);
        assert.equal(context.err?.message, jwt.errInvalidToken);

        jwt.alg = undefined;
    });

});

describe("JWT with users middleware tests", () => {

    const tokens = {};

    before(async () => {
        await astart({ api: 1, roles: "users,sqlite" });

        const context = {};
        const { user } = await api.users.aget("test");
        if (user) {
            await api.users.acreateSession(context, user, { nocookie: true, age: 60000 });
        }

        api.acl.router.add("*", "/jwt/*", "*");
        api.app.use("/jwt/*", jwt, { handle: users.handle, sessionType: ["jwt"] });
        api.app.all("/jwt/1", (context) => { context.json({ login: context.user?.login, type: context.session?.type }) });

        const exp = context.session.exp;
        const sig = context.session.sig;
        tokens.test = (await JWT.sign({ sub: user.id, exp, sig }, secret, "HS256")).token;
        tokens.testId = (await JWT.sign({ id: user.id, exp, sig }, secret, "HS256")).token;
        tokens.unknown = (await JWT.sign({ sub: "unknown-user", exp }, secret, "HS256")).token;
        tokens.expired = (await JWT.sign({ sub: user.id, exp: Math.floor((Date.now() - 10000) / 1000) }, secret, "HS256")).token;
    });

    it('should authenticate jwt sessions via users middleware', async () => {
        await acheckAccess({ config: [
            { get: "/jwt/1", status: 200, match: { login: "test", type: "jwt" }, headers: { authorization: "Bearer " + tokens.test } },
            { get: "/jwt/1", status: 200, match: { login: "test", type: "jwt" }, headers: { authorization: "Bearer " + tokens.testId } },
            { get: "/jwt/1", status: 401, headers: { authorization: "Bearer " + tokens.unknown } },
            { get: "/jwt/1", status: 401 },
            { get: "/jwt/1", status: 401, headers: { authorization: "Bearer " + tokens.expired } },
        ] });
    });

    after(async () => {
        await app.astop()
    })
});