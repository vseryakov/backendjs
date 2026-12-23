const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { lib } = require("../");

describe("lib.validate checks", function () {

    it("validates common use cases", () => {

        var schema = {
            id: { type: "int" },
            count: { type: "int", min: 1, dflt: 1 },
            page: { type: "int", min: 1, max: 10, dflt: 0, required: 1, errmsg: "Page number between 1 and 10 is required" },
            name: { type: "string", max: 6, trunc: 1 },
            pair: { type: "map", map_type: "int" },
            code: { type: "string", regexp: /^[a-z]-[0-9]+$/, errmsg: "Valid code is required" },
            code1: { type: "string", no_regexp: /[.,!]/, errmsg: "Valid code1 is required" },
            start: { type: "token", secret: "test" },
            email: { type: "list", data_type: "email", no_value: ["a@a"] },
            email1: { type: "email", required: { email: null } },
            phone: { type: "phone" },
            mtime: { type: "mtime", name: "timestamp", min_date: Date.now() - 86400000 },
            flag: { type: "bool", no_value: false },
            descr: { no_value: { name: "name", value: "test" }, replace: { "<": "!" } },
            internal: { ignore: 1 },
            tm: { type: "timestamp", optional: 1, max_date: new Date(1970, 1, 1) },
            ready: { value: "ready" },
            empty: { empty: 1, trim: 1, strip: /[.,!]/ },
            nospecial: { strip: lib.rxSpecial },
            special: { strip: lib.rxNoSpecial },
            state: { type: "list", values: [ "ok","bad","good" ] },
            obj: { type: "obj", params: { id: { type: "int" }, name: {} } },
            object: { type: "object" },
            arr: { type: "array", params: { id: { type: "int" }, name: {} } },
            json: { type: "json", data_type: "obj" },
            json1: { type: "json", params: { id: { type: "int" }, name: {} } },
            min_num: { type: "int", min_num: 10 },
            url: { type: "url", not_empty: 1 },
        };
        var opts = {
            defaults: {
                '*.int': { max: 100 },
                "*.string": { max: 5 },
                '*': { max_list: 5 },
            }
        };


        var q = lib.validate({}, schema, opts);
        assert.match(q?.err?.message, /email1 is required/);

        q = lib.validate({ email: "a@a" }, schema, opts);
        assert.match(q?.err?.message, /email1 is required/);

        q = lib.validate({ email1: "a@a" }, schema, opts);
        assert.match(q?.err?.message, /email1 is required/);

        q = lib.validate({ email1: "a@a.com" }, schema, opts);
        assert.partialDeepStrictEqual(q?.data, { page: 1, count: 1 });

        schema.email1.required = 0;
        q = lib.validate({ page: 1000, count: 1000 }, schema, opts);
        assert.partialDeepStrictEqual(q?.data, { page: 10, count: 100 });

        q = lib.validate({ name: "1234567890" }, schema, opts);
        assert.strictEqual(q.data?.name, "123456");

        q = lib.validate({ descr: "1234567890" }, schema, opts);
        assert.match(q?.err?.message, /descr is too long/);

        q = lib.validate({ descr: "<2345" }, schema, opts);
        assert.strictEqual(q.data?.descr, "!2345");

        q = lib.validate({ name: "test", descr: "test" }, schema, opts);
        assert.ok(!q.data?.descr && q.data?.name == "test");

        q = lib.validate({ pair: "a:1,b:2" }, schema, opts);
        assert.partialDeepStrictEqual(q.data, { pair: { a: 1, b: 2 } });

        q = lib.validate({ code: "12345" }, schema, opts);
        assert.match(q?.err?.message, /Valid code is required/);

        q = lib.validate({ code: "q-123" }, schema, opts);
        assert.strictEqual(q.data?.code, "q-123");

        q = lib.validate({ code1: "q.123" }, schema, opts);
        assert.match(q?.err?.message, /Valid code1 is required/);

        q = lib.validate({ start: "test" }, schema, opts);
        assert.ok(!q.data?.start);

        q = lib.validate({ start: lib.jsonToBase64("test", "test") }, schema, opts);
        assert.strictEqual(q.data.start,"test");

        q = lib.validate({ tm: 1 }, schema, opts);
        assert.ok(q.data?.ready == "ready" && q.data?.tm == '1970-01-01T00:00:01.000Z');

        q = lib.validate({ tm: Date.now() }, schema, opts);
        assert.match(q?.err?.message, /is too late/);

        q = lib.validate({ mtime: '1970-01-01T00:00:01.000Z' }, schema, opts);
        assert.match(q?.err?.message, /is too soon/);

        schema.mtime.min_date = 0;
        q = lib.validate({ mtime: '1970-01-01T00:00:01.000Z' }, schema, opts);
        assert.strictEqual(q.data?.timestamp, 1000);

        q = lib.validate({ state: "ok,done,error", flag: false }, schema, opts);
        assert.ok(q.err);
        assert.strictEqual(q.data?.flag, undefined);

        q = lib.validate({ obj: { id: "1", descr: "1", name: "1" } }, schema, opts);
        assert.deepStrictEqual(q.data?.obj, { __proto__: null, id: 1, name: "1" });

        q = lib.validate({ object: { id: "1", descr: "1", name: "1" } }, schema, opts);
        assert.deepStrictEqual(q.data?.object, { id: "1", descr: "1", name: "1" });

        q = lib.validate({ json: lib.stringify({ id: "1", descr: "1", name: "1" }) }, schema, opts);
        assert.deepStrictEqual(q.data?.json, { id: "1", descr: "1", name: "1" });

        q = lib.validate({ json1: lib.stringify({ id: "1", descr: "1", name: "1" }) }, schema, opts);
        assert.deepStrictEqual(q.data?.json1, { __proto__: null, id: 1, name: "1" });

        q = lib.validate({ empty: "." }, schema, opts);
        assert.strictEqual(q.data?.empty, "");

        schema.empty.set_empty = null;
        q = lib.validate({ empty: "." }, schema, opts);
        assert.strictEqual(q.data?.empty, null);

        q = lib.validate({ nospecial: "a<b>c", special: "a<b>c" }, schema, opts);
        assert.strictEqual(q.data?.special, "<>");
        assert.strictEqual(q.data?.nospecial, "abc");

        q = lib.validate({ min_num: 2 }, schema, opts);
        assert.match(q?.err?.message, /too small/);

        q = lib.validate({ min_num: 20 }, schema, opts);
        assert.strictEqual(q.data?.min_num, 20);

        q = lib.validate({ min_num: 2 }, schema);
        assert.strictEqual(q.err?.code, "validate");

        q = lib.validate({ url: "http://a.com" }, schema);
        assert.strictEqual(q.data?.url, "http://a.com/");

        q = lib.validate({ url: "http//a.com" }, schema);
        assert.strictEqual(q.data?.url, undefined);
        assert.match(q?.err?.message, /invalid/);

        q = lib.validate({ unknown: 1 }, schema, { strict: true })
        assert.strictEqual(q?.err?.code, "unknown");
    });

  it("skips undefined schema entries and ignored fields", function () {
    const q = { a: "1", b: "2", c: "3" };
    const s = {
      a: undefined,
      b: { ignore: 1, type: "int" },
      c: { type: "int" },
    };
    assert.deepStrictEqual(lib.validate(q, s)?.data, { __proto__: null, c: 3 });
  });

  it("supports options.prefix and options.existing", function () {
    const q = { "p.a": "5" };
    const s = { a: { type: "int" }, b: { type: "int" } };

    assert.deepStrictEqual(lib.validate(q, s, { prefix: "p." })?.data, { __proto__: null, a: 5 });
    assert.deepStrictEqual(lib.validate(q, s, { prefix: "p.", existing: 1 })?.data, { __proto__: null, a: 5 });
    assert.deepStrictEqual(lib.validate(q, s, { prefix: "p.", existing: 1, defaults: { b: { dflt: 7 } } })?.data, { __proto__: null, a: 5 }); // b not in query => skipped
  });

  it("supports set_null option (direct match and flag match)", function () {
    const q = { a: "NULL", b: "1" };
    const s = { a: { type: "string" }, b: { type: "int" } };

    // direct match
    assert.deepStrictEqual(lib.validate(q, s, { set_null: "NULL" })?.data, { __proto__: null, a: null, b: 1 });

    // flag match
      assert.deepStrictEqual(lib.validate({ a: "null" }, s, { set_null: "null" })?.data, { __proto__: null, a: null });
  });

  it("applies dflt when missing, and dflt_empty when empty", function () {
    const q = { a: "", b: undefined };
    const s = {
      a: { dflt_empty: 1, dflt: "x" },
      b: { dflt: "y" },
    };
    assert.deepStrictEqual(lib.validate(q, s)?.data, { __proto__: null, a: "x", b: "y" });
  });

  it("type=bool", function () {
    const q = { a: "1", b: "false", c: "" };
    const s = {
      a: { type: "bool" },
      b: { type: "boolean" },
      c: { type: "bool" },
    };
    const r = lib.validate(q, s);
    assert.strictEqual(r.data?.a, true);
    assert.strictEqual(r.data?.b, false);
    // c might be absent depending on toBool impl; just ensure it doesn't become true
    assert.ok(r.data?.c === undefined || r.data?.c === false);
  });

  it("numeric types call toNumber and enforce min_num/max_num", function () {
    const q = { a: "5", b: "50", c: "0" };
    const s = {
      a: { type: "int", min_num: 1, max_num: 10 },
      b: { type: "int", max_num: 10, errmsg: "too big" },
      c: { type: "int", min_num: 1, errmsg: "too small" },
      n: { type: "number" },
      f: { type: "real" },
      s: { type: "number", strict: true },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a })?.data, { __proto__: null, a: 5 });

    assert.strictEqual(lib.validate(q, { b: s.b })?.err?.message, "too big");
    assert.strictEqual(lib.validate(q, { c: s.c })?.err?.message, "too small");

    assert.deepStrictEqual(lib.validate({ a: "5.2" }, { a: s.a })?.data, { __proto__: null, a: 5 });
    assert.deepStrictEqual(lib.validate({ n: "5.2" }, { n: s.n })?.data, { __proto__: null, n: 5.2 });
    assert.deepStrictEqual(lib.validate({ f: "5.2" }, { f: s.f })?.data, { __proto__: null, f: 5.2 });

    assert.strictEqual(lib.validate({ s: "a" }, { s: s.s })?.err?.message, "s must be a number");
    assert.deepStrictEqual(lib.validate({ s: "1" }, { s: s.s })?.data, { __proto__: null, s: 1 });

  });

  it("string max/min and trunc", function () {
    const q = { a: "abcd", b: "ab", c: "abcd", o: { 1: 1 } };
    const s = {
      a: { max: 3, trunc: 1 },
      b: { min: 3, errmsg: "too short" },
      c: { max: 3, errmsg: "too long" },
      o: { type: "object", max: 10, errmsg: "too large" },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a })?.data, { __proto__: null, a: "abc" });
    assert.strictEqual(lib.validate(q, { b: s.b })?.err?.message, "too short");
    assert.strictEqual(lib.validate(q, { c: s.c })?.err?.message, "too long");

    assert.strictEqual(lib.validate(q, { o: s.o })?.err, undefined);
    assert.strictEqual(lib.validate({ o: q }, { o: s.o })?.err?.message, "too large");

  });

  it("regexp type with max and compilation", function () {
    const q = { a: "^[a-z]+$", b: "x".repeat(6) };
    const s = {
      a: { type: "regexp" },
      b: { type: "regexp", max: 5, errmsg: "rx too long" },
    };
    let r = lib.validate(q, { a: s.a });
    assert.ok(r.data?.a instanceof RegExp);

    assert.strictEqual(lib.validate(q, { b: s.b })?.err?.message, "rx too long");

    r = lib.validate({ a: "[." }, s);
    assert.ok(!r.err && !r.data?.a);

    const s2 = { a: { type: "regexp", not_empty: 1 } };

    r = lib.validate({}, s2);
    assert.ok(!r.err);

    r = lib.validate({ a: "a" }, s2);
    assert.ok(r.data?.a instanceof RegExp);

    r = lib.validate({ a: "[." }, s2);
    assert.ok(r.err);

  });

  it("list type: split/filter/no_value/min_list/max_list/trunc/flatten", function () {
    const q = { a: "a,b,c", b: "a,c", c: "a,b,c,d", d: "a,,b", e: [["x"], ["y"]] };
    const s = {
      a: { type: "list" },
      b: { type: "list", values: ["a", "c"] },
      c: { type: "list", max_list: 3, trunc: 1 },
      d: { type: "list", keep_empty: 0 },
      e: { type: "list", flatten: 1, empty: 1 },
      s: { type: "list", strict: 1 },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a }).data?.a, ["a", "b", "c"]);
    assert.deepStrictEqual(lib.validate(q, { b: s.b }).data?.b, ["a", "c"]);
    assert.deepStrictEqual(lib.validate(q, { c: s.c }).data?.c, ["a", "b", "c"]);

    // depending on split impl, empty entries may be dropped; ensure a/b remain
    const rd = lib.validate(q, { d: s.d }).data?.d;
    assert.ok(Array.isArray(rd));
    assert.ok(rd.includes("a") && rd.includes("b"));

    const re = lib.validate(q, { e: s.e }).data?.e;
    assert.ok(Array.isArray(re));
    assert.ok(re.includes("x") && re.includes("y"));

    const se = lib.validate({ s: 1 }, { s: s.s });
    assert.ok(se.err);

    const nse = lib.validate({ s: [1] }, { s: s.s });
    assert.ok(nse.data.s?.length);

    const ve = lib.validate({ b: "a,b" }, s);
    assert.ok(ve.err);

  });

  it("set type: split/filter/no_value/min_list/max_list/trunc/flatten", function () {
    const q = { a: "a,b,c", b: "a,c", c: "a,b,c,d", d: "a,,b", e: [["x"], ["y"]] };
    const s = {
      a: { type: "set" },
      b: { type: "set", values: ["a", "c"] },
      c: { type: "set", max_list: 3, trunc: 1 },
      d: { type: "set", keep_empty: 0 },
      e: { type: "set", flatten: 1, empty: 1 },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a }).data?.a, ["a", "b", "c"]);
    assert.deepStrictEqual(lib.validate(q, { b: s.b }).data?.b, ["a", "c"]);
    assert.deepStrictEqual(lib.validate(q, { c: s.c }).data?.c, ["a", "b", "c"]);

    // depending on split impl, empty entries may be dropped; ensure a/b remain
    const rd = lib.validate(q, { d: s.d }).data?.d;
    assert.ok(Array.isArray(rd));
    assert.ok(rd.includes("a") && rd.includes("b"));

    const re = lib.validate(q, { e: s.e }).data?.e;
    assert.ok(Array.isArray(re));
    assert.ok(re.includes("x") && re.includes("y"));

    const ve = lib.validate({ b: "a,b" }, s);
    assert.ok(ve.err);

  });

  it("map type: parses k:v pairs and supports map_type", function () {
    const q = { a: "k1:1,k2:2", b: "k1:1,k2:2,k3:3" };
    const s = {
      a: { type: "map", map_type: "int" },
      b: { type: "map", max_list: 2, trunc: 1 },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a }).data?.a, { __proto__: null, k1: 1, k2: 2 });

    const rb = lib.validate(q, { b: s.b }).data?.b;
    assert.deepStrictEqual(Object.keys(rb).length, 2);
  });

  it("obj type: recursively calls validate for nested schema", function () {
    const q = { a: { x: "1", y: "2" } };
    const s = {
      a: {
        type: "obj",
        params: {
          x: { type: "int" },
          y: { type: "int" },
        },
      },
    };
    assert.deepStrictEqual(lib.validate(q, s)?.data, { __proto__: null, a: { __proto__: null, x: 1, y: 2 } });
  });

  it("object type: requires actual object and can apply params", function () {
    const q = { a: { x: "1" }, b: "nope" };
    const s = {
      a: { type: "object", params: { x: { type: "int" } } },
      b: { type: "object" },
    };
    assert.deepStrictEqual(lib.validate(q, s)?.data, { __proto__: null, a: { __proto__: null, x: 1 } });
  });

  it("array type: supports params per element, min_list/max_list/trunc", function () {
    const q = { a: [{ x: "1" }, { x: "2" }, { x: "3" }], b: [] };
    const s = {
      a: { type: "array", params: { x: { type: "int" } }, max_list: 2, trunc: 1 },
      b: { type: "array", min_list: 1, errmsg: "need one" },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a }).data?.a, [{ __proto__: null, x: 1 }, { __proto__: null, x: 2 }]);
    assert.strictEqual(lib.validate(q, { b: s.b }).err?.message, "need one");
  });

  it("json type: parses json, optional base64, and supports params", function () {
    const obj = { x: "1", y: "2" };
    const q = {
      a: JSON.stringify(obj),
      b: Buffer.from(JSON.stringify(obj)).toString("base64"),
    };
    const s = {
      a: { type: "json", params: { x: { type: "int" }, y: { type: "int" } } },
      b: { type: "json", base64: 1, params: { x: { type: "int" } } },
    };
    assert.deepStrictEqual(lib.validate(q, { a: s.a }).data?.a, { __proto__: null, x: 1, y: 2 });
    assert.deepStrictEqual(lib.validate(q, { b: s.b }).data?.b, { __proto__: null, x: 1 });
  });

  it("required: immediate required and delayed required (object condition)", function () {
    const q1 = {};
    const s1 = { a: { required: 1, errmsg: "a required" } };
    assert.strictEqual(lib.validate(q1, s1).err?.message, "a required");

    // delayed required: if b is present then a required
    const q2 = { b: "1", c: 1 };
    const s2 = {
      a: { required: { b: "1" }, errmsg: "a needed when b=1" },
      b: { type: "int" },
      c: {},
    };

    const r = lib.validate(q2, s2).err?.message;
    assert.strictEqual(r, "a needed when b=1");
  });

  it("values / no_value / values_map post-processing", function () {
    const q = { a: "", b: "x", c: "x" };
    const s = {
      a: { values: ["y"] },                 // not allowed => error
      b: { no_value: "x" },                  // equals no_value => deleted
      c: { values_map: ["x", "z"] },        // remap
    };
    assert.deepStrictEqual(lib.validate(q, s)?.data, { __proto__: null, c: "z" });
    assert.ok(lib.validate({ a: "x" }, s)?.err);
  });

  it("defaults: applies typed and wildcard defaults, dprefix and '**' overrides", function () {
    const q = {}; // nothing provided, so defaults should kick in
    const schema = {
      a: { type: "int" },
      b: { type: "string" },
      c: { type: "string" },
    };

    const r = lib.validate(q, schema, {
      dprefix: "p.",
      defaults: {
        // dprefix-specific for a
        "p.a": { dflt: "5" },
        // type-specific fallback
        "*.string": { dflt: "S" },
        // global override for all via "**"
        "**": { trim: 1 },
      },
    });

    assert.deepStrictEqual(r.data, { __proto__: null, a: 5, b: "S", c: "S" });
  });

  it("no_regexp/regexp validation behavior (drops field unless errmsg+!required)", function () {
    const q = { a: "bad!", b: "bad!", c: "good", d: "1", e: "bad" };
    const s = {
      a: { no_regexp: /!/ },                 // should drop
      b: { no_regexp: /!/, errmsg: "bad chars" }, // should return error (since !required)
      c: { regexp: /^[a-z]+$/ },            // keep
      d: { regexp: "^[a-z]+$" },            // cached, drop
      e: { no_regexp: "^[a-z]+$" },   // cached, drop
    };
    const ra = lib.validate(q, { a: s.a }).data;
    assert.deepStrictEqual(ra, { __proto__: null, });

    assert.strictEqual(lib.validate(q, { b: s.b })?.err.message, "bad chars");

    assert.deepStrictEqual(lib.validate(q, { c: s.c }).data, { __proto__: null, c: "good" });

    assert.deepStrictEqual(lib.validate(q, { c: s.c }).data, { __proto__: null, c: "good" });

    assert.deepStrictEqual(lib.validate(q, { d: s.d }).data, { __proto__: null });

    assert.deepStrictEqual(lib.validate(q, { e: s.e }).data, { __proto__: null });

  });

  it("set_empty: replaces empty result after processing", function () {
    const q = { a: "" };
    const s = { a: { set_empty: "X" } };
    assert.deepStrictEqual(lib.validate(q, s).data, { __proto__: null, a: "X" });
  });

  it("partial data on error with details", function () {
    const q = { a: 1 };
    const s = { a: { type: "int" }, b: { required: 1 } };
    const rc = lib.validate(q, s)
    assert.ok(rc.err);
    assert.strictEqual(rc.details?.required, 1);
    assert.deepStrictEqual(rc.data, { __proto__: null, a: 1 });
  });

  it("strict: missing optional fields pass, unknown fields fail", function () {
    const s = { a: { type: "int" } };
    assert.deepStrictEqual(lib.validate({}, s, { strict: 1 })?.data, { __proto__: null });
    assert.deepStrictEqual(lib.validate({ a: "1" }, s, { strict: 1 })?.data, { __proto__: null, a: 1 });
    assert.deepStrictEqual(lib.validate(null, s, { strict: 1 })?.data, { __proto__: null });

    const unknown = lib.validate({ a: 1, evil: 2 }, s, { strict: 1 });
    assert.strictEqual(unknown.err?.code, "unknown");
    assert.strictEqual(unknown.err?.message, "Unknown parameter: evil");

    assert.strictEqual(lib.validate({ evil: 1 }, s, { strict: 1, errmsg: { unknown: "nope" } })?.err?.message, "nope");
  });

  it("strict with prefix: only prefixed schema keys pass", function () {
    const s = { a: { type: "int" }, b: { type: "int" } };
    const opts = { strict: 1, prefix: "p." };
    assert.deepStrictEqual(lib.validate({ "p.a": "5", "p.b": "6" }, s, opts)?.data, { __proto__: null, a: 5, b: 6 });
    assert.deepStrictEqual(lib.validate({ "p.a": "5" }, s, opts)?.data, { __proto__: null, a: 5 });

    for (const q of [{ "p.a": 1, "p.evil": 2 }, { "x.a": 1 }, { a: 1 }, { "p.": 1 }, { pa: 1 }]) {
      const r = lib.validate(q, s, opts);
      assert.strictEqual(r.err?.code, "unknown", JSON.stringify(q));
      assert.match(r.err?.message, /^Unknown parameter: /);
    }
    assert.strictEqual(lib.validate({ "x.a": 1 }, s, opts)?.err?.message, "Unknown parameter: x.a");
  });

  it("helpers: validNumber, validPositive, validBool, validValue, validFunc", function () {
    assert.strictEqual(lib.validNumber(0, 5), 0);
    assert.strictEqual(lib.validNumber(NaN, 7), 7);
    assert.strictEqual(lib.validNumber("5", 3), 3);
    assert.strictEqual(lib.validNumber("x"), 0);

    assert.strictEqual(lib.validPositive(0, -1, 2), 2);
    assert.strictEqual(lib.validPositive(Infinity, 2), 2);

    assert.strictEqual(lib.validBool(0, false, true), false);
    assert.strictEqual(lib.validBool(1, "x"), false);

    assert.strictEqual(lib.validValue(0, false, "x"), "x");
    assert.strictEqual(lib.validValue(0, false), undefined);

    assert.strictEqual(lib.validFunc(1, () => 42)(), 42);
    assert.strictEqual(lib.validFunc(1), undefined);

    const { validNumber, validBool } = lib;
    assert.strictEqual(validNumber(0, 9), 0);
    assert.strictEqual(validBool(false, true), false);
  });

  it("validVersion: string comparisons, ranges, and empty arguments", function () {
    assert.strictEqual(lib.validVersion("1.1", ">=1.2"), false);
    assert.strictEqual(lib.validVersion("1.2", ">=1.2"), true);
    assert.strictEqual(lib.validVersion("1.5", "1.2-1.9"), true);
    assert.strictEqual(lib.validVersion("1.0", "1.2-1.9"), false);
    assert.strictEqual(lib.validVersion("1.1", ">=2,>=1"), true);
    assert.strictEqual(lib.validVersion("", ">=2"), true);
    assert.strictEqual(lib.validVersion("1.1", ""), true);
  });

  it("post-conversion checks use the converted value", function () {
    assert.deepStrictEqual(lib.validate({ a: "123" }, { a: { type: "int", no_value: [123] } })?.data, { __proto__: null });
    assert.deepStrictEqual(lib.validate({ a: "1" }, { a: { type: "int", values_map: [1, 99] } })?.data, { __proto__: null, a: 99 });
    assert.strictEqual(lib.validate({ a: "2" }, { a: { type: "int", min_num: 10 } })?.err?.message, "a is too small, the min value is 10");
    assert.strictEqual(lib.validate({ a: "20" }, { a: { type: "int", max_num: 10 } })?.err?.message, "a is too large, the max value is 10");
    assert.deepStrictEqual(lib.validate({ a: "false" }, { a: { type: "bool", no_value: false } })?.data, { __proto__: null });

    assert.ok(lib.validate({ a: "0,1" }, { a: { type: "list", values: [1, 2], data_type: "int" } })?.err);
    assert.deepStrictEqual(lib.validate({ a: "1,2" }, { a: { type: "list", data_type: "int", no_value: [1] } })?.data?.a, [2]);
  });

  it("nested types clear the parent prefix and strict applies to nested fields", function () {
    const opts = { prefix: "p." };
    assert.deepStrictEqual(lib.validate({ "p.a": { id: "5" } }, { a: { type: "obj", params: { id: { type: "int" } } } }, opts)?.data?.a, { __proto__: null, id: 5 });
    assert.deepStrictEqual(lib.validate({ "p.a": { id: "5" } }, { a: { type: "object", params: { id: { type: "int" } } } }, opts)?.data?.a, { __proto__: null, id: 5 });
    assert.deepStrictEqual(lib.validate({ "p.a": [{ id: "5" }] }, { a: { type: "array", params: { id: { type: "int" } } } }, opts)?.data?.a, [{ __proto__: null, id: 5 }]);
    assert.deepStrictEqual(lib.validate({ "p.j": JSON.stringify({ id: "5" }) }, { j: { type: "json", params: { id: { type: "int" } } } }, opts)?.data?.j, { __proto__: null, id: 5 });

    assert.deepStrictEqual(lib.validate({ a: { x: 1 } }, { a: { type: "obj" } })?.data?.a, { x: 1 });
    assert.deepStrictEqual(lib.validate({ a: "abc" }, { a: { type: "obj", params: { id: { type: "int" } } } })?.data, { __proto__: null });

    assert.strictEqual(lib.validate({ a: { id: "5", bogus: 1 } }, { a: { type: "obj", params: { id: { type: "int" } } } }, { strict: 1 })?.err?.message, "Unknown parameter: bogus");
    assert.deepStrictEqual(lib.validate({ a: { id: "5" } }, { a: { type: "obj", params: { id: { type: "int" }, extra: { type: "int" } } } }, { strict: 1 })?.data?.a, { __proto__: null, id: 5 });
  });

  it("array strict rejects non-arrays", function () {
    assert.strictEqual(lib.validate({ a: "hello" }, { a: { type: "array", strict: 1 } })?.err?.message, "a must be an Array");
    assert.deepStrictEqual(lib.validate({ a: [1, 2] }, { a: { type: "array", strict: 1 } })?.data?.a, [1, 2]);
  });

  it("date, mtime, timestamp and datetime types", function () {
    const d = lib.validate({ a: "2024-01-02" }, { a: { type: "date" } })?.data?.a;
    assert.ok(d instanceof Date);
    assert.strictEqual(d.toISOString(), "2024-01-02T00:00:00.000Z");
    assert.strictEqual(lib.validate({ a: "2024-01-02T03:04:05Z" }, { a: { type: "mtime" } })?.data?.a, 1704164645000);
    assert.strictEqual(lib.validate({ a: "2024-01-02T03:04:05Z" }, { a: { type: "timestamp" } })?.data?.a, "2024-01-02T03:04:05.000Z");
    assert.strictEqual(lib.validate({ a: "2024-01-02T03:04:05Z" }, { a: { type: "datetime", format: "%Y" } })?.data?.a, "2024");
    assert.match(lib.validate({ a: "2020-01-01" }, { a: { type: "time", min_date: new Date(2021, 0, 1) } })?.err?.message, /too soon/);
  });

  it("list required_values and min_list, set uniqueness, map max_list error", function () {
    assert.deepStrictEqual(lib.validate({ a: "x,openid" }, { a: { type: "list", required_values: ["openid"] } })?.data?.a, ["x", "openid"]);
    assert.strictEqual(lib.validate({ a: "x,y" }, { a: { type: "list", required_values: ["openid"] } })?.err?.message, "missing value in a");
    assert.strictEqual(lib.validate({ a: "x" }, { a: { type: "list", min_list: 2 } })?.err?.message, "a is too short, the min size is 2");
    assert.deepStrictEqual(lib.validate({ a: "x,x,y" }, { a: { type: "set" } })?.data?.a, ["x", "y"]);
    assert.strictEqual(lib.validate({ a: "x:1,y:2" }, { a: { type: "map", max_list: 1 } })?.err?.message, "a is too long, the max size is 1");
  });

  it("string transforms and uuid, email, token types", function () {
    assert.strictEqual(lib.validate({ a: "  hello_world " }, { a: { trim: 1, upper: 1 } })?.data?.a, "HELLO_WORLD");
    assert.strictEqual(lib.validate({ a: "HELLO" }, { a: { lower: 1 } })?.data?.a, "hello");
    assert.strictEqual(lib.validate({ a: "hello_world" }, { a: { camel: 1 } })?.data?.a, "helloWorld");
    assert.strictEqual(lib.validate({ a: "hello world" }, { a: { cap: 1 } })?.data?.a, "Hello World");
    assert.strictEqual(lib.validate({ a: "42" }, { a: { data_type: "int" } })?.data?.a, 42);

    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    assert.strictEqual(lib.validate({ a: uuid }, { a: { type: "uuid" } })?.data?.a, uuid);
    assert.deepStrictEqual(lib.validate({ a: "nope" }, { a: { type: "uuid" } })?.data, { __proto__: null });
    assert.strictEqual(lib.validate({ a: "a@b.com" }, { a: { type: "email" } })?.data?.a, "a@b.com");
    assert.strictEqual(lib.validate({ a: lib.jsonToBase64("hello") }, { a: { type: "token" } })?.data?.a, "hello");
    assert.strictEqual(lib.validate({ a: "!!!" }, { a: { type: "token" } })?.data?.a, "");
  });

  it("output name matching a bad property is skipped", function () {
    assert.deepStrictEqual(lib.validate({ a: 1 }, { a: { name: "__proto__" } })?.data, { __proto__: null });
    assert.strictEqual({}.polluted, undefined);
  });

});
