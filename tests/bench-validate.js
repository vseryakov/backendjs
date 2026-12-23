// node tests/bench-validate.js (Zod must be available locally or via NODE_PATH)
const assert = require("node:assert/strict");
const { lib } = require("../");
const { z } = require("zod");

const username = /^[a-z][a-z0-9_]{2,29}$/;
const phone = /^\+[1-9]\d{7,14}$/;
const country = /^[A-Z]{2}$/;
const postalCode = /^\d{5}(-\d{4})?$/;
const scope = /^openid(?: (?:profile|email|offline_access))*$/;
const challenge = /^[A-Za-z0-9_-]{43}$/;

const list = z.string().transform(s => s.split(",").map(x => x.trim()).filter(Boolean));
const unique = list.transform(items => [...new Set(items)]);
const json = z.string().transform((s, ctx) => {
    try {
        return JSON.parse(s);
    } catch {
        ctx.addIssue({ code: "custom", message: "Invalid JSON" });
        return z.NEVER;
    }
});
const tags = "books, travel, fiction, books, history, travel";
const dimensions = '{"width":30,"height":20,"depth":10}';

const forms = {
    signup: {
        schema: {
            username: { required: 1, regexp: username },
            email: { required: 1, type: "email" },
            first_name: { required: 1, trim: 1, max: 60 },
            last_name: { required: 1, trim: 1, max: 60 },
            phone: { required: 1, regexp: phone },
            country: { required: 1, regexp: country },
            locale: { required: 1, regexp: /^[a-z]{2}-[A-Z]{2}$/ },
            newsletter: { type: "bool", dflt: false },
            terms: { required: 1, values: ["accepted"] },
            password: { required: 1, min: 12, max: 128 },
        },
        zod: z.object({
            username: z.string().regex(username),
            email: z.string().email(),
            first_name: z.string().trim().min(1).max(60),
            last_name: z.string().trim().min(1).max(60),
            phone: z.string().regex(phone),
            country: z.string().regex(country),
            locale: z.string().regex(/^[a-z]{2}-[A-Z]{2}$/),
            newsletter: z.boolean().default(false),
            terms: z.literal("accepted"),
            password: z.string().min(12).max(128),
        }),
        valid: {
            username: "maya_chen", email: "maya@example.com", first_name: " Maya ", last_name: "Chen",
            phone: "+15035550123", country: "US", locale: "en-US", newsletter: true,
            terms: "accepted", password: "River-stone-42!",
        },
        invalid: { password: "short" },
    },
    registration: {
        schema: {
            name: { required: 1, trim: 1, max: 100 },
            email: { required: 1, type: "email" },
            company: { trim: 1, max: 100 },
            job_title: { trim: 1, max: 80 },
            phone: { required: 1, regexp: phone },
            event_id: { required: 1, regexp: /^evt_\d+$/ },
            ticket_type: { required: 1, values: ["standard", "student", "vip"] },
            tickets: { required: 1, type: "int", min_num: 1, max_num: 10 },
            address: { required: 1, type: "obj", params: {
                street: { required: 1, max: 120 },
                city: { required: 1, max: 80 },
                state: { required: 1, regexp: /^[A-Z]{2}$/ },
                zip: { required: 1, regexp: postalCode },
            } },
        },
        zod: z.object({
            name: z.string().trim().min(1).max(100),
            email: z.string().email(),
            company: z.string().trim().max(100).optional(),
            job_title: z.string().trim().max(80).optional(),
            phone: z.string().regex(phone),
            event_id: z.string().regex(/^evt_\d+$/),
            ticket_type: z.enum(["standard", "student", "vip"]),
            tickets: z.coerce.number().int().min(1).max(10),
            address: z.object({
                street: z.string().min(1).max(120),
                city: z.string().min(1).max(80),
                state: z.string().regex(/^[A-Z]{2}$/),
                zip: z.string().regex(postalCode),
            }),
        }),
        valid: {
            name: " Maya Chen ", email: "maya@example.com", company: "Northwind", tickets: "2",
            job_title: "Engineer", phone: "+15035550123", event_id: "evt_2026", ticket_type: "standard",
            address: { street: "42 Oak St", city: "Portland", state: "OR", zip: "97205" },
        },
        invalid: { tickets: "11" },
    },
    catalog: {
        schema: {
            query: { required: 1, trim: 1, max: 100 },
            categories: { required: 1, type: "set", separator: "," },
            stores: { required: 1, type: "list", separator: ",", data_type: "int" },
            max_price: { required: 1, type: "number", min_num: 1 },
            in_stock: { type: "bool" },
            page: { type: "int", min_num: 1 },
        },
        zod: z.object({
            query: z.string().trim().min(1).max(100),
            categories: unique.pipe(z.array(z.string()).min(1)),
            stores: list.pipe(z.array(z.coerce.number().int()).min(1)),
            max_price: z.coerce.number().min(1),
            in_stock: z.stringbool().optional(),
            page: z.coerce.number().int().min(1).optional(),
        }),
        valid: { query: " guide ", categories: tags, stores: "12, 34, 56, 78, 90, 123", max_price: "49.95", in_stock: "true", page: "2" },
        invalid: { page: "-1" },
    },
    shipment: {
        schema: {
            tracking: { required: 1, regexp: /^[A-Z]{2}\d{10}$/ },
            stops: { required: 1, type: "list", separator: "," },
            weight: { required: 1, type: "number", min_num: 0.01 },
            dimensions: { required: 1, type: "json", params: {
                width: { required: 1, type: "number", min_num: 1 },
                height: { required: 1, type: "number", min_num: 1 },
                depth: { required: 1, type: "number", min_num: 1 },
            } },
        },
        zod: z.object({
            tracking: z.string().regex(/^[A-Z]{2}\d{10}$/),
            stops: list.pipe(z.array(z.string()).min(1)),
            weight: z.coerce.number().min(0.01),
            dimensions: json.pipe(z.object({
                width: z.coerce.number().min(1), height: z.coerce.number().min(1), depth: z.coerce.number().min(1),
            })),
        }),
        valid: { tracking: "US1234567890", stops: "SEA, PDX, SFO", weight: "3.75", dimensions },
        invalid: { dimensions: '{"width":30,"height":20,"depth":-1}' },
    },
    webhook: {
        schema: {
            endpoint: { type: "url", required: 1 },
            events: { type: "set", separator: ",", required: 1, values: ["created", "updated", "deleted"] },
            metadata: { type: "json", required: 1 },
            enabled: { type: "bool" },
            retries: { type: "int", min_num: 0, max_num: 10 },
        },
        zod: z.object({
            endpoint: z.string().url(),
            events: unique.pipe(z.array(z.enum(["created", "updated", "deleted"])).min(1)),
            metadata: json,
            enabled: z.stringbool().optional(),
            retries: z.coerce.number().int().min(0).max(10).optional(),
        }),
        valid: {
            endpoint: "https://app.example.com/events", events: "created, updated, created, deleted",
            metadata: '{"region":"us-west","team":"billing"}', enabled: "true", retries: "3",
        },
        invalid: { retries: "11" },
    },
    oidc: {
        schema: {
            client_id: { required: 1, max: 128 },
            redirect_uri: { required: 1, type: "url" },
            response_type: { required: 1, values: ["code"] },
            scope: { required: 1, regexp: scope },
            state: { required: 1, min: 16, max: 256 },
            nonce: { required: 1, min: 16, max: 256 },
            response_mode: { values: ["query", "form_post"] },
            prompt: { values: ["login", "consent", "select_account"] },
            login_hint: { type: "email" },
            max_age: { type: "int", min_num: 0 },
            code_challenge_method: { required: 1, values: ["S256"] },
            code_challenge: { required: 1, regexp: challenge },
        },
        zod: z.object({
            client_id: z.string().min(1).max(128),
            redirect_uri: z.string().url(),
            response_type: z.literal("code"),
            scope: z.string().regex(scope),
            state: z.string().min(16).max(256),
            nonce: z.string().min(16).max(256),
            response_mode: z.enum(["query", "form_post"]).optional(),
            prompt: z.enum(["login", "consent", "select_account"]).optional(),
            login_hint: z.string().email().optional(),
            max_age: z.coerce.number().int().min(0).optional(),
            code_challenge_method: z.literal("S256"),
            code_challenge: z.string().regex(challenge),
        }),
        valid: {
            client_id: "web-portal", redirect_uri: "https://app.example.com/callback",
            response_type: "code", scope: "openid profile email", response_mode: "query",
            prompt: "login", login_hint: "maya@example.com", max_age: "3600",
            state: "af0ifjsldkjZ8p4tyS", nonce: "n-0S6_WzA2MjK3d98Q",
            code_challenge_method: "S256", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        },
        invalid: { code_challenge: "too-short" },
    },
};

function benchmark(validate)
{
    for (let i = 0; i < 2000; i++) validate();
    const rates = [];
    for (let round = 0; round < 5; round++) {
        const start = performance.now();
        for (let i = 0; i < 10000; i++) validate();
        rates.push(10000 * 1000 / (performance.now() - start));
    }
    return Math.round(rates.sort((a, b) => a - b)[2]);
}

const results = {};
for (const [name, { schema, zod, valid, invalid }] of Object.entries(forms)) {
    for (const [label, input] of Object.entries({ valid, invalid: { ...valid, ...invalid } })) {
        const validate = () => lib.validate(input, schema);
        const parse = () => zod.safeParse(input);
        const a = validate(), b = parse();
        assert.equal(!a.err, label === "valid", `${name} ${label}: lib.validate`);
        assert.equal(b.success, label === "valid", `${name} ${label}: Zod`);
        if (b.success) assert.deepEqual(structuredClone(a.data), b.data);
        results[`${name} ${label}`] = {
            "lib.validate": benchmark(validate),
            "Zod.safeParse": benchmark(parse),
        };
    }
}
console.log(`Node ${process.version}, Zod ${require("zod/package.json").version}: median validations/sec (5 × 10,000)`);
console.table(results);

const checks = {
    string: [{}, z.string(), tags],
    regexp: [forms.shipment.schema.tracking, forms.shipment.zod.shape.tracking, forms.shipment.valid.tracking],
    email: [forms.signup.schema.email, forms.signup.zod.shape.email, forms.signup.valid.email],
    url: [forms.webhook.schema.endpoint, forms.webhook.zod.shape.endpoint, forms.webhook.valid.endpoint],
    bool: [{ type: "bool" }, z.stringbool(), "true"],
    int: [{ type: "int" }, z.coerce.number().int(), "123"],
    number: [{ type: "number" }, z.coerce.number(), "49.95"],
    list: [{ type: "list", separator: "," }, list, tags],
    set: [{ type: "set", separator: "," }, unique, tags],
    "list of ints": [forms.catalog.schema.stores, forms.catalog.zod.shape.stores, forms.catalog.valid.stores],
    json: [{ type: "json" }, json, dimensions],
    "json + fields": [forms.shipment.schema.dimensions, forms.shipment.zod.shape.dimensions, dimensions],
};
const timings = [];
for (const [check, [field, validator, value]] of Object.entries(checks)) {
    const input = { value };
    const schema = { value: { required: 1, ...field } };
    const zod = z.object({ value: validator });
    const validate = () => lib.validate(input, schema);
    const parse = () => zod.safeParse(input);
    const a = validate(), b = parse();
    assert.ok(!a.err && b.success, check);
    assert.deepEqual(structuredClone(a.data), b.data, `${lib.inspect(field)}, ${value}`);
    timings.push({ check, "lib.validate": Math.round(1e9 / benchmark(validate)), "Zod.safeParse": Math.round(1e9 / benchmark(parse)) });
}
console.log("Single-field forms: median ns/validation, slowest lib.validate first");
console.table(timings.sort((a, b) => b["lib.validate"] - a["lib.validate"]));
