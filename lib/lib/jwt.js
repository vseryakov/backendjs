
/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2025
 *
 *  Derived from Hono https://github.com/honojs
 */
'use strict';

const crypto = require('node:crypto');
const lib = require(__dirname + '/../lib');

const utf8Encoder = new TextEncoder();

const pemToBinary = (pem) => Buffer.from(pem.replace(/-+(BEGIN|END).*/g, "").replace(/\s/g, ""), "base64");
const encodeJwt = (str) => lib.toBase64url(JSON.stringify(str)).replaceAll("=", "");
const decodeJwt = (str) => lib.jsonParse(lib.fromBase64url(str), { logger: "debug" })

const isTokenHeader = (obj) => (typeof obj === "object" && obj ?
                                (obj.alg && /^(HS|RS|PS|ES)[0-9]{3}$|^EdDSA$/.test(obj.alg)) &&
                                (!obj.typ || obj.typ === "JWT") :
                                false);

const exportJwk = async (key) => {
    const { kty, alg, e, n, crv, x, y } = await crypto.subtle.exportKey("jwk", key);
    return { kty, alg, e, n, crv, x, y, key_ops: ["verify"] };
}

/**
 * JSON Web Tokens support
 * @module lib/JWT
 */

lib.JWT = {

    /**
     * @var {object} - Supported algorithms, for hash and signing
     * @memberof module:lib/JWT
     * @default
     */
    algorithms: {
        HS256: { name: "HMAC", hash: { name: "SHA-256" } },
        HS384: { name: "HMAC", hash: { name: "SHA-384" } },
        HS512: { name: "HMAC", hash: { name: "SHA-512" } },
        RS256: { name: "RSASSA-PKCS1-v1_5", hash: { name: "SHA-256" } },
        RS384: { name: "RSASSA-PKCS1-v1_5", hash: { name: "SHA-384" } },
        RS512: { name: "RSASSA-PKCS1-v1_5", hash: { name: "SHA-512" } },
        PS256: { name: "RSA-PSS", hash: { name: "SHA-256" }, saltLength: 32 },
        PS384: { name: "RSA-PSS", hash: { name: "SHA-384" }, saltLength: 48 },
        PS512: { name: "RSA-PSS", hash: { name: "SHA-512" }, saltLength: 64 },
        ES256: { name: "ECDSA", namedCurve: "P-256", hash: { name: "SHA-256" } },
        ES384: { name: "ECDSA", namedCurve: "P-384", hash: { name: "SHA-384" } },
        ES512: { name: "ECDSA", namedCurve: "P-521", hash: { name: "SHA-512" } },
        EdDSA: { name: "Ed25519", namedCurve: "Ed25519" },
    },

    /**
    * @param {object} payload - data to sign including JWT reserved properties below
    * @param {number} [payload.exp] - The token is checked to ensure it has not expired.
    * @param {number} [payload.nbf] - The token is checked to ensure it is not being used before a specified time.
    * @param {number} [payload.iat] - The token is checked to ensure it is not issued in the future.
    * @param {string} [payload.iss] - The token is checked to ensure it has been issued by a trusted issuer.
    * @param {string|string[]} [payload.aud] - The token is checked to ensure it is intended for a specific audience.
    * @param {string|object|CryptoKey} privateKey
    * @param {string} [alg=HS256]
    * @return {Promise} with object result in format { header, token, err }
    * @example
    * const { token } = await lib.JWT.sign(payload, secret, "HS512")
    * const { err } = await lib.JWT.verify(token, secret)
    * @memberof module:lib/JWT
    * @method sign
    * @async
    */
    async sign(payload, privateKey, alg = "HS256")
    {
        const header = typeof privateKey === "object" && privateKey?.alg ?
            { alg: privateKey.alg, typ: "JWT", kid: privateKey.kid } :
            { alg, typ: "JWT" };


        const token = `${encodeJwt(header)}.${encodeJwt(payload)}`;

        const algorithm = lib.JWT.algorithms[alg];

        try {
            const cryptoKey = await this.importPrivateKey(privateKey, algorithm);
            const signature = await crypto.subtle.sign(algorithm, cryptoKey, utf8Encoder.encode(token));
            return {
                header,
                token: `${token}.${lib.toBase64url(signature).replaceAll("=", "")}`
            };
        } catch (err) {
            return { err }
        }
    },

    /**
    * @param {string} token
    * @param {string|object|CryptoKey} publicKey
    * @param {object} [options]
    * @param {string|string[]} [options.alg=HS256] - algorithm to check, ignore alg from header, if a list allow only alg from it
    * @param {string | RegExp} [options.iss] - The expected issuer used for verifying the token
    * @param {boolean} [options.jwks] - this is JWKS verification
    * @param {boolean} [options.nbf] - Verify the `nbf` claim (default: `true`)
    * @param {boolean} [options.exp] - Verify the `exp` claim (default: `true`)
    * @param {boolean} [options.iat] - Verify the `iat` claim (default: `true`)
    * @param {string | string[] | RegExp} [options.aud] - Acceptable audience(s) for the token
    * @return {Promise} withh object result in format { header, payload, err }
    * @memberof module:lib/JWT
    * @method verify
    * @async
    */
    async verify(token, publicKey, options)
    {
        const { alg, iss, nbf = true, exp = true, iat = true, aud, jwks } = options || lib.empty;

        const [h, p, s] = lib.split(token, ".");

        const header = decodeJwt(h);
        if (!isTokenHeader(header)) {
            return { err: new Error("JWT.verify: invalid header") };
        }

        publicKey = Array.isArray(publicKey) ? publicKey.find(x => x?.kid === header.kid) : publicKey;
        if (!publicKey) {
            return { err: new Error("JWT.verify: invalid public key") };
        }

        let algo = lib.isEmpty(alg) ? "HS256" : alg;
        if (Array.isArray(algo)) {
            if (header.alg) {
                if (!algo.includes(header.alg)) {
                    return { err: new Error("JWT.verify: unsupported alg") }
                }
                algo = header.alg;
            } else {
                algo = algo[0];
            }
        }

        if (jwks && ["HS256", "HS384", "HS512"].includes(algo)) {
            return { err: new Error("JWT.verify: invalid alg") }
        }

        const payload = decodeJwt(p);
        if (!payload) {
            return { err: new Error("JWT.verify: invalid payload") };
        }

        const now = lib.now();
        if (nbf && payload.nbf && payload.nbf > now) {
            return { err: new Error("JWT.verify: not before") };
        }
        if (exp && payload.exp && payload.exp <= now) {
            return { err: new Error("JWT.verify: expired") };
        }
        if (iat && payload.iat && now < payload.iat) {
            return { err: new Error("JWT.verify: issued at") };
        }
        if (iss) {
            if (!payload.iss) {
                return { err: new Error("JWT.verify: no issuer") };
            }
            if ((typeof iss === "string" && payload.iss !== iss) ||
                (iss instanceof RegExp && !iss.test(payload.iss))) {
                    return { err: new Error("JWT.verify: invalid issuer") };
            }
        }
        if (aud) {
            const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
            if (!audiences.some((x) => (aud instanceof RegExp ? aud.test(x) :
                typeof aud === "string" ? x === aud :
                Array.isArray(aud) && aud.includes(x)))) {
                    return { err: new Error("JWT.verify: invalid audience") };
            }
        }

        const algorithm = lib.JWT.algorithms[algo];

        try {
            const cryptoKey = await this.importPublicKey(publicKey, algorithm);
            const rc = await crypto.subtle.verify(algorithm, cryptoKey, lib.fromBase64url(s, true), utf8Encoder.encode(`${h}.${p}`));
            return rc ? { header, payload } : { err: new Error("JWT.verify: invalid signature") };

        } catch (err) {
            return { err }
        }
    },


    /**
     * @param {string|object|CryptoKey} key - a private key to import, string can be a secret or PEM
     * @param {string} algorithm
     * @return {Promise} A Promise that fulfills with the imported key as a CryptoKey object.
     * @memberof module:lib/JWT
     * @method importPrivateKey
     * @async
     */
    importPrivateKey(key, algorithm)
    {
        if (key instanceof CryptoKey) {
            if (key.type !== "private" && key.type !== "secret") {
                throw new Error(`unexpected key type: CryptoKey.type is ${key.type}, expected private or secret`);
            }
            return key;
        }
        if (typeof key === "object") {
            return crypto.subtle.importKey("jwk", key, algorithm, false, ["sign"]);
        }
        if (typeof key === "string" && key.includes("PRIVATE")) {
            return crypto.subtle.importKey("pkcs8", pemToBinary(key), algorithm, false, ["sign"]);
        }
        return crypto.subtle.importKey("raw", utf8Encoder.encode(key), algorithm, false, ["sign"]);
    },

    /**
     * @param {string|object|CryptoKey} key - a public key to import, string can be a secret or PEM
     * @param {string} algorithm
     * @return {Promise} A Promise that fulfills with the imported key as a CryptoKey object.
     * @memberof module:lib/JWT
     * @method importPublicKey
     * @async
     */
    async importPublicKey(key, algorithm)
    {
        if (key instanceof CryptoKey) {
            if (key.type === "public" || key.type === "secret") {
                return key;
            }
            if (key.type === "private") {
                key = await exportJwk(key);
            }
        }
        if (typeof key === "string" && key.includes("PRIVATE")) {
            const privateKey = await crypto.subtle.importKey("pkcs8", pemToBinary(key), algorithm, true, ["sign"]);
            key = await exportJwk(privateKey);
        }
        if (typeof key === "object") {
            return crypto.subtle.importKey("jwk", key, algorithm, false, ["verify"]);
        }
        if (typeof key === "string" && key.includes("PUBLIC")) {
            return crypto.subtle.importKey("spki", pemToBinary(key), algorithm, false, ["verify"]);
        }
        return crypto.subtle.importKey("raw", utf8Encoder.encode(key), algorithm, false, ["verify"]);
    },

    /**
     * Create a key pair for the given algorithm
     * @param {string} alg
     * @param {string} [kid] - key id to set in the key object
     * @return {object} a private key exported in jwk format, kid: is alywas set, can be empty
     * @method createKeyPair
     * @memberof module:lib/JWT
    */
    async createKeyPair(alg, kid)
    {
        const algo = lib.JWT.algorithms[alg];
        if (!algo) {
            return { err: new Error("JWT.createKeyPair: unsupported alg") };
        }

        try {
            const { privateKey } = await crypto.subtle.generateKey({ name: algo.name, namedCurve: algo.namedCurve }, true, ['sign', 'verify']);
            return { ...await crypto.subtle.exportKey("jwk", privateKey), alg, kid: lib.isString(kid) };
        } catch (err) {
            return { err }
        }
    },

    /**
    * Resolve the verification key from the JWKS or from the configured public key/secret
    * @param {string} url
    * @param {object} [options]
    * @param {string} [options.kid] - return only keys with matching kid
    * @param {int} [options.age] - cache keys age in ms
    * @returns {Promise} { err, keys }, array of keys for asymmetric algorithms
    * @memberof module:lib/JWT
    * @method getKeys
    * @async
    */
    async getKeys(url, options)
    {
        url = lib.isString(url);
        if (!url) return { err: lib.newError("JWKS invalid url") };

        let keys;

        if (options?.age > 0) {
            keys = this.lru.get(url);
        }

        if (!keys) {
            if (/^https?:\/\//i.test(url)) {
                const { err, ok, obj } = await lib.afetch({ url, noredirects: true });
                if (!ok) {
                    return { err: err || lib.newError("JWKS fetch failed") };
                }
                keys = obj;
            } else {
                const { err, data } = await lib.areadFile(url, { json: true });
                if (err) return { err };
                keys = data;
            }
            keys = lib.isArray(keys, keys?.keys);
            if (!lib.isArray(keys)) {
                return { err: lib.newError("JWKS must contain at least one key") };
            }

            if (options?.age > 0) {
                this.lru.put(url, keys, Date.now() + options.age);
            }
        }

        keys = options?.kid?.length ? keys.filter(x => options.kid.includes(x?.kid)) :
                                      keys.slice(0);

        return { keys };
    },

    lru: new lib.LRUCache()

}

