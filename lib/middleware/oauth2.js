/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2025
 *
 */
'use strict';

/**
  * @module middleware/oauth2
 */

const lib = require(__dirname + '/../lib');
const body = require(__dirname + '/body');
const logger = require(__dirname + '/../logger');
const api = require(__dirname + '/../api');

const mod =

/**
 * ## OAuth2/OIDC authorization flow with PKCE using {@link module:api/users}.
 *
 * Each key must have the "kid" property which is uniquer key ID.
 * Publish new P-384 JWKs on all hosts before switching kid. Keep previous public keys
 * until tokens expire. To hide previous keys just add property "hidden":true.
 * Keys can be generated using {@link module:lib/JWT.createKeyPair}.
 *
 * ```
 * api-users-table = bk_user
 * middleware-oauth2-enable = true
 * middleware-oauth2-issuer = https://auth.example.com/oauth2
 * middleware-oauth2-redirect = https://app.example.com/oauth2/callback
 * middleware-oauth2-kid = k1
 * middleware-oauth2-keys = [{"kid":k1":"kty":"EC","crv":"P-384","x":"...","y":"...","d":"..."}]
 * middleware-oauth2-keys-file = /app/jwks.json
 * ```
 *
 * Refresh tokens expire with the browser session or on logout.
 *
 * Set `middleware-oauth2-refresh-age` in milliseconds
 * to limit the lifetime of each new refresh token, including replacements issued on rotation.
 *
 * Every refresh rotates it, so clients must not refresh concurrently.
 *
 * ## Client credentials for server-to-server flow
 *
 * An user record must exist in the users table, the `id` is the client_id, the `client_secret` is the `oauth2_secret`
 * column that may contain several keys, for the rotation purposes.
 *
 * Each saved secret must be hashed with SHA256, no plain text, the client uses the plain text secret.
 *
 * To get new access token, send a request with to the `/token` endpoint with `grant_type=client_credentials` in the body and
 * with user id and plain oauth2_secret in the
 * Basic authentication header or as client_id/client_secret in the body.
 *
 * Use code or shell to set secret for quick testing:
 *
 * ```bash
 * node -e "var bk=require('backendjs');var str=bk.lib.uuid();bk.api.users.update('test',{oauth2_secret:str});console.log(str)"
 *
 * Or
 *
 * str=$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")
 * bksh -user-update login test oauth2_secret $str
 * echo $str
 * ```
 *
 * ## Rate limiting
 *
 * The login form posts credentials to `/authorize`, it is not covered by `/login` rate limits, so protect it explicitly:
 *
 * ```
 * middleware-limiter-enable = true
 * middleware-limiter-ip-post-/oauth2/authorize = rate:1
 * middleware-limiter-path-post-/oauth2/authorize = rate:10
 * ```
 *
 * Session reuse on `/authorize` redirects from another site requires `api-session-same-site = lax`,
 * with the default `strict` the browser does not send the session cookie and the user has to log in every time.
 */

module.exports = {
    name: "middleware.oauth2",

    args: [
        { name: "enable", type: "boolean", descr: "Enable IdP middleware globally" },
        { name: "issuer", type: "url", value_strip: /\/+$/, descr: "Full issuer url" },
        { name: "redirect", type: "url", descr: "Registered redirect URI" },
        { name: "keys", type: "json", ephemeral: true, onupdate, descr: "List of JWKs" },
        { name: "keys-file", type: "file", json: true, ephemeral: true, onupdate, logger: "error", descr: "File with list JWKs" },
        { name: "kid", descr: "Active signing key ID" },
        { name: "alg", descr: "JWK algoritm name" },
        { name: "code-age", type: "int", min: 30000, descr: "Authorization code age in ms" },
        { name: "refresh-age", type: "int", min: 300000, descr: "Refresh token age in ms" },
        { name: "token-age", type: "int", min: 60000, descr: "Access token age in ms" },
        { name: "keys-age", type: "int", min: 0, descr: "Public keys age in ms for /jwks endpoint" },
    ],

    tables: {
        bk_user: {
            oauth2_tokens: { type: "list" },
            oauth2_secret: { type: "list", convert: { hash: "sha256" } },
        },
    },
    key: null,
    keys: [],
    publicKeys: [],
    keysAge: 3600000,
    codeAge: 30000,
    tokenAge: 3600000,
    refreshAge: 3600000*6,
    alg: "ES384",
    response_types: ["code"],
    scopes: ["openid", "profile", "email"],
    claims: ["sub", "iss", "aud", "exp", "iat", "auth_time", "nonce", "name", "email"],
    code_challenge_methods: ["S256"],
    prompt_values: ["none", "login"],
    token_endpoint_auth_methods: ["none", "client_secret_basic", "client_secret_post"],
    grant_types: ["authorization_code", "refresh_token", "client_credentials"],
    subject_types: ["public"],
};

function onupdate(value, options)
{
    if (!lib.isArray(value)) return;

    for (let key of value) {
        if (!key?.kid || !key.kty || !key.d) continue;
        const old = mod.keys.find(x => x.kid === key.kid);
        if (old) {
            key = Object.assign(old, key);
        } else {
            mod.keys.push(key);
        }
        if (key.kid === mod.kid) mod.key = key;
    }

    mod.publicKeys = mod.keys.
                     filter(x => (x.kid && !x.hidden)).
                     map(({ kid, alg, kty, crv, x, y, n, e }) => ({ kid, alg, kty, crv, x, y, n, e, use: "sig" }));
}

mod.configureMiddleware = function(_options, callback)
{
    if (!mod.enable || !mod.issuer) return callback();

    if (!mod.redirect) {
        logger.error("configureMiddleware:", mod.name, "requires valid redirect URI");
        return callback();
    }

    mod.key ??= mod.keys.find(x => x.kid === mod.kid);

    if (!mod.key) {
        logger.error("configureMiddleware:", mod.name, "requires a valid signing key:", mod.kid);
        return callback();
    }

    const path = mod.issuer.pathname.replace(/\/$/g, "");

    api.app.get(path + "/.well-known/openid-configuration", (context) => {
        context.json({
            issuer: mod.issuer.href,
            authorization_endpoint: mod.issuer.href + "/authorize",
            token_endpoint: mod.issuer.href + "/token",
            userinfo_endpoint: mod.issuer.href + "/userinfo",
            jwks_uri: mod.issuer.href + "/jwks",
            scopes_supported: mod.scopes,
            response_types_supported: mod.response_types,
            grant_types_supported: mod.grant_types,
            token_endpoint_auth_methods_supported: mod.token_endpoint_auth_methods,
            prompt_values_supported: mod.prompt_values,
            claims_supported: mod.claims,
            code_challenge_methods_supported: mod.code_challenge_methods,
            subject_types_supported: mod.subject_types,
            id_token_signing_alg_values_supported: [mod.alg],
            authorization_response_iss_parameter: true
        });
    });

    api.app.get(path + "/jwks", (context) => {
        context.setHeader("Cache-Control", `public, max-age=${Math.floor(mod.keysAge/1000)}`);
        context.json({ keys: mod.publicKeys });
    });

    api.app.get(path + "/authorize", authorize);
    api.app.post(path + "/authorize", checkOrigin, body, authorize);

    api.app.post(path + "/token", body, token);

    api.app.get(path + "/userinfo", userinfo);
    api.app.post(path + "/userinfo", userinfo);

    api.app.post(path + "/logout", checkOrigin, (context) => {
        api.users.verifySession(context, (err) => {
            if (err) return context.reply(err);
            api.users.logout(context, (err) => context.reply(err));
        });
    });
    callback();
}

function checkOrigin(context, next)
{
    const origin = context.req.headers.origin;
    if (origin && origin !== mod.issuer.origin) {
        return context.reply({ status: 403, error: "access_denied" });
    }
    next();
}

async function authorize(context)
{
    const post = context.method === "POST";

    const { data, err, details } = api.validate(context, {
        client_id: { required: true },
        redirect_uri: { required: true, values: [mod.redirect.href] },
        state: { required: true, max: 1024 },
        response_type: { required: true, values: ["code"], error: "unsupported_response_type" },
        code_challenge: { required: true, regexp: /^[\w-]{43}$/ },
        code_challenge_method: { required: true, values: mod.code_challenge_methods },
        scope: { required: true, type: "set", separator: " ", values: mod.scopes, error: "invalid_scope" },
        nonce: { max: 1024 },
        max_age: { type: "int", mult: 1000 },
        prompt: { type: "set",  separator: " ", max_list: 1, values: mod.prompt_values },
        totp_code: {},
        mfa_code: {},
        login: {},
    });

    if (err) {
        logger.debug("authorize:", mod.name, err, details);
        if (err.name === "client_id" || err.name === "redirect_uri") {
            return context.reply({ status: 400, error: "invalid_request" });
        }

        context.redirect(post ? 303 : 302, mod.redirect.href, {
            error: details?.error || "invalid_request",
            state: data?.state,
            iss: mod.issuer.href
        });
        return;
    }

    let account;

    if (post) {

        const { err, user } = await api.users.alogin(context);
        if (err || !user) {
            loginForm(context, data, {
                login: data.login,
                error: err?.message || "Invalid login or password",
                mfa: err?.code === "MFA" ? user.mfa_code ? "mfa" : "totp" : "",
            });
            return;
        }
        account = user;

    } else {

        const { err, user } = await api.users.averifySession(context);
        if (err || !user ||
            data.prompt?.includes("login") ||
            (data.max_age >= 0 && Date.now() > context.session.iat + data.max_age)) {

            if (data.prompt?.includes("none")) {
                context.redirect(post ? 303 : 302, mod.redirect.href, {
                    error: "login_required",
                    state: data?.state,
                    iss: mod.issuer.href
                });
            } else {
                loginForm(context, data);
            }
            return;
        }
        account = user;
    }

    const { code, oauth2_token } = createCode(context, account, data);
    const save = await api.users.aupdateSessions(account, { add: oauth2_token, column: "oauth2_tokens", expire: true });

    context.redirect(context.method === "POST" ? 303 : 302, mod.redirect.href, {
        error: save.err ? "server_error" : undefined,
        code,
        state: data.state,
        iss: mod.issuer.href
    });
}

async function userinfo(context)
{
    context.setHeader("Cache-Control", "no-store");

    const error = () => {
        context.setHeader("WWW-Authenticate", 'Bearer error="invalid_token"');
        context.reply({ status: 401, error: "invalid_token" });
    };

    if (context.auth?.type !== "Bearer" || !context.auth.token) {
        return error();
    }

    const { payload, err } = await lib.JWT.verify(context.auth.token, mod.publicKeys, {
        alg: mod.alg,
        iss: mod.issuer.href,
        aud: mod.issuer.href + "/userinfo",
    });
    if (err || payload?.token_use !== "access" || payload.client_id !== mod.clientId) {
        return error();
    }

    const { user } = await api.users.aget({ id: payload.sub });
    if (!api.users.verifyUserSession(user, payload.sid)) {
        return error();
    }

    context.json({
        sub: payload.sub,
        ...userClaims(user, payload.scope)
    });
}

function token(context)
{
    context.setHeader("Cache-Control", "no-store");

    switch (context.body?.grant_type) {
    case "client_credentials":
        return clientCredentials(context);

    case "authorization_code":
        return authorizationCode(context);

    case "refresh_token":
        return refreshToken(context);

    default:
        context.reply({ status: 400, error: "unsupported_grant_type" });
    }
}

async function clientCredentials(context)
{
    const error = (err) => {
        if (context.auth) {
            context.setHeader("WWW-Authenticate", `Basic realm="oauth2",error="${err.message}"`);
        }
        context.reply(err);
    }

    const { err, data, details } = api.validate(context, {
        client_id: { required: true, dflt: context.auth?.user },
        client_secret: { required: true, dflt: context.auth?.password },
    });

    if (err) {
        logger.debug("clientCredentials:", mod.name, err, details);
        return error({ status: 400, error: details?.error || "invalid_request" });
    }

    const { user } = await api.users.aget({ login: data.client_id });
    if (!user) {
        return error({ status: 401, error: "invalid_client" });
    }

    const secret = data.client_secret;
    if (!lib.split(user.oauth2_secret).some(x => lib.timingSafeEqual(x, lib.hash(secret)))) {
        return error({ status: 401, error: "invalid_client" });
    }

    await api.users.acreateSession(context, user, { nocookie: true, age: mod.tokenAge });

    context.json({
        token_type: 'Bearer',
        access_token: context.session.value,
        expires_in: Math.floor(mod.tokenAge/1000),
        expires: context.session.exp,
    });

}

async function authorizationCode(context)
{
    const { err, data, details } = api.validate(context, {
        client_id: { required: true, error: "invalid_client" },
        code: { required: true, max: 1024 },
        redirect_uri: { required: true, values: [mod.redirect.href] },
        code_verifier: { required: true, regexp: /^[\w.~-]{43,128}$/ },
    });

    if (err) {
        logger.debug("token:", mod.name, err, details);
        context.reply({ status: 400, error: details?.error || "invalid_request" });
    }

    const { user } = await api.users.aget({ id: data.code.split(".")[0] });
    if (!user) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    const auth_code = findToken(user, data.code);
    if (!auth_code) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    if (lib.hash(body.code_verifier, "sha256", "base64url") !== auth_code.code_challenge) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    const access = await createAccessToken(context, user, auth_code);
    if (access.err) {
        logger.error("token:", mod.name, user.id, access);
        return context.reply({ status: 500, error: "server_error" });
    }

    const refresh = createRefreshToken(user, auth_code);

    const save = await api.users.aupdateSessions(user, {
        add: refresh.oauth2_token,
        del: auth_code.oauth2_token,
        column: "auth_tokens",
        expire: true
    });
    if (save.err) {
        logger.error("token:", mod.name, user.id, save);
        return context.reply({ status: 500, error: "server_error" });
    }

    access.token.refresh_token = refresh.token;
    context.json(access.token);
}

async function refreshToken(context)
{
    const { err, data, details } = api.validate(context, {
        client_id: { required: true, values: [mod.clientId], dflt: context.auth?.user },
        client_secret: { required: !!mod.clientSecret, dlft: context.auth?.password },
        refresh_token: { required: true, type: "list", separator: ".", min_list: 2, max: 1024 },
    });
    if (err) {
        logger.debug("token:", mod.name, err, details);
        context.reply({ status: 400, error: details?.error || "invalid_request" });
    }

    if (data.client_secret && !lib.timingSafeEqual(mod.clientSecret, data.client_secret)) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    const [id, family] = data.refresh_token;

    const { user } = await api.users.aget({ id });
    if (!user) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    const auth_token = findToken(user, data.refresh_token);
    if (!auth_token) {
        return context.reply({ status: 400, error: "invalid_grant" });
    }

    const access = await createAccessToken(context, user, auth_token);
    if (access.err) {
        logger.error("refreshToken:", mod.name, user.id, access);
        return context.reply({ status: 500, error: "server_error" });
    }

    const refresh = createRefreshToken(user, auth_token, family);

    const save = await api.users.aupdateSessions(user, {
        add: refresh.oauth2_token,
        del: auth_token.oauth2_token,
        column: "auth_tokens",
        expire: true
    });
    if (save.err) {
        logger.error("refreshToken:", mod.name, user.id, save);
        return context.reply({ status: 500, error: "server_error" });
    }

    token.refresh_token = refresh.token;
    context.json(token);
}

function createCode(context, user, body)
{
    const details = lib.jsonToBase64({
        client_id: body.client_id,
        scope: body.scope,
        sid: context.session.exp,
        auth_time: Math.floor(context.session.iat/1000),
        nonce: body.nonce,
        redirect_uri: body.redirect_uri,
        code_challenge: body.code_challenge,
    });
    const code = user.id + "." + lib.uuid();
    const oauth2_token = `${Date.now() + mod.codeAge}.${lib.hash(code, "sha256", "hex")}.${details}`;
    return { code, oauth2_token };
}

function createRefreshToken(user, code, family)
{
    const details = lib.jsonToBase64({
        client_id: code.client_id,
        scope: code.scope,
        sid: code.sid,
        auth_time: code.auth_time
    });
    const token = `${user.id}.${lib.uuid()}.${family}`;
    const exp = Math.max(code.sid, Date.now() + mod.refreshAge);
    const oauth2_token = `${exp}.${lib.hash(token, "sha256", "hex")}.${details}.${family}`;
    return { token, oauth2_token };
}

async function createAccessToken(context, user, code)
{
    const now = lib.now();
    const age = Math.floor(mod.tokenAge/1000);

    const claims = {
        iss: mod.issuer.href,
        sub: user.id,
        iat: now,
        exp: now + age
    };

    const token = {
        token_type: "Bearer",
        scope: code.scope.join(" "),
        expires_in: age
    };

    const access = await lib.JWT.sign({
        ...claims,
        aud: mod.issuer.href + "/userinfo",
        token_use: "access",
        client_id: code.client_id,
        scope: code.scope,
        sid: code.sid
    }, mod.key, mod.alg);

    if (access.err) {
        logger.error("createAccessToken:", mod.name, user.id, access.err);
        return access;
    }
    token.access_token = access.token;

    if (code.scope.includes("openid")) {
        const id_token = await lib.JWT.sign({
            ...claims,
            aud: code.client_id,
            nonce: code.nonce,
            auth_time: code.auth_time,
            ...userClaims(user, code.scope)
        }, mod.key, mod.alg);

        if (id_token.err) {
            return id_token;
        }
        token.id_token = id_token.token;
    }

    return { token };
}

function userClaims(user, scope)
{
    const claims = {};
    for (const i in scope) {
        switch (scope[i]) {
        case "profile":
            if (user.name) {
                claims.name = user.name;
            }
            break;

        case "email":
            if (lib.toEmail(user.login)) claims.email = user.login; else
            if (lib.toEmail(user.email)) claims.email = user.email;
            break;
        }
    }
    return claims;
}

function findToken(user, token)
{
    const token_hash = lib.hash(token, "sha256", "hex");
    for (const i in user?.oauth2_tokens) {
        const [ exp, hash, data, family ] = lib.split(user.oauth2_tokens[i], ".");
        if (token_hash === hash && Number.parseInt(exp) > Date.now()) {
            return {
                exp,
                data: lib.base64ToJson(data),
                family,
                oauth2_token: user.oauth2_tokens[i],
            };
        }
    }
}

function loginForm(context, data, options)
{
    const { mfa, login, error } = options || {};
    context.setHeader("Cache-Control", "no-store");
    context.setHeader("X-Frame-Options", "DENY");
    context.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    context.send(error ? 401 : 200,
`<!DOCTYPE html>
<html>
<head><title>Login</title>
<style>body{font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;margin:0}
form{padding:2em;border:1px solid #ccc;border-radius:8px}
input{display:block;margin:0.5em 0;padding:0.5em;width:200px}
button{padding:0.5em 2em}p{color:#c00}</style></head>
<body>
<form method="POST">
${["client_id", "redirect_uri", "response_type", "state", "scope", "nonce", "code_challenge", "code_challenge_method"].map(name =>
    `<input type="hidden" name="${name}" value="${lib.textToEntity(Array.isArray(data[name]) ? data[name].join(" ") : data[name])}">`).join("\n")
}
${error ? `<p>${lib.textToEntity(error)}</p>` : ""}
<input type="text" name="login" placeholder="Login" value="${lib.textToEntity(login)}" required>
<input type="password" name="secret" placeholder="Password" required>
${mfa ? `<input name="${mfa === "totp" ? "totp_code" : "mfa_code"}" placeholder="Verification code" required>` : ""}
<button type="submit">Login</button>
</form>
</body>
</html>`, "text/html");
}
