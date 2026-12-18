# Using Schema Validation

`lib.validate` is the single place backendjs turns raw request data into typed,
sanitized values. It does two things at once:

1. **Validates** — checks formats, ranges, required fields, returns an error on bad input.
2. **Converts** — turns incoming data into the types your DB and code expect
   (`"123"` → number, `"2024-01-01"` → Date).

Validation is intentionally **not strict**: most fields are *converted* first, then
checked. A numeric field accepts `"123"` and works with the number. Only with `strict`
(or added range/regexp checks) does an invalid value error out instead of being coerced.

---

## Two entry points

### `api.validate(context, schema, options)` — use this in handlers

Reads `context.body` (falls back to `context.query`) and applies global defaults
automatically (text capped at 512 chars, json at 4 KB, objects at 32 KB, arrays at 512
items). It also applies per-path defaults from `api-defaults-<LIMIT>-<NAME>` config.

```js
const { err, data } = api.validate(context, {
    login: { type: "email", required: true },
    password: { required: true },
    code: { type: "int", min_num: 100000 },
});
if (err) return context.reply(err);   // err is {status, message, name, code}
```

`api.validate` never throws — always returns `{ err, data }`. Reply with `err` when set.

### `lib.validate(query, schema, options)` — low-level

Same logic, but you pass the raw object yourself (e.g. `context.body`) and manage
global limits/defaults. Use it outside API routes (workers, jobs, CLI).

---

## Schema format

A plain object: each key is the property name, the value describes how to validate/convert it.

```js
{
    id:       { type: "int" },
    email:    { type: "email", required: true },
    count:    { type: "int", min: 1, max: 100, dflt: 5 },
    name:     { type: "string", max: 32 },
    state:    { values: ["ok", "bad", "good"] },
    created:  { type: "datetime" },      // set to now when empty
    meta:     { type: "json", params: { id: { type: "int" }, name: { required: true } } },
}
```

- **`type`** converts the value. Omit for pass-through string.
- **`required`** — error if final value is empty (`1`/`true`, or an object for compound checks).
- **`dflt`** — default when missing/empty. **`name`** — store under a different key.
- **`label`** — friendly error message name. **`ignore`** — skip the parameter.

**Types**: `string`/`text`/`uuid`, `bool`, `int`/`number`/`float`/`counter`/`now`/`random`,
`list`/`set`, `map`/`obj`/`object`/`array`/`json`, `date`/`time`/`timestamp`/`mtime`/`datetime`,
and format-checked `email`/`url`/`phone`/`e164`/`regexp`/`token`.

---

## Common options

| Option | Effect |
|--------|--------|
| `required` | error if final value is empty |
| `min` / `max` | min/max length (strings/lists/maps) |
| `min_num` / `max_num` | min/max numeric value |
| `strict` | reject invalid format/range instead of coercing |
| `regexp` / `no_regexp` | must / must not match |
| `values` | allowed values; others dropped |
| `dflt` | default when missing/empty |
| `trim` / `upper` / `lower` / `cap` | string transforms |
| `replace` / `strip` | character replacements / removals |
| `trunc` | truncate over-`max` instead of erroring |
| `errmsg` | custom message with `@label@`, `@max@` placeholders |
| `optional` | date types: don't set current time when empty |

---

## Global defaults and limits

`api.validate` always applies `api.defaults` to cap sizes (malicious/fat client protection):

```
*.string 512  *.json 4000  *.object/array 32000  *.list 512
```

Override per call via `options.defaults` (`{ "*.string": { max: 1024 } }`), or globally
with config `api-defaults-<LIMIT>-<NAME>`:

```ini
api-defaults-max-name = 128              # every string field
api-defaults-maxlist-/endpoint-groups = 255   # list on /endpoint route
```

---

## In the API

### 1. Manual validation in handlers (most common)

Define a schema once, reuse across routes:

```js
const schema = {
    first_name: { required: 1, max: 32 },
    email: { type: "email" },
    logo: { type: "url" },
};

function createContact(context) {
    const { err, data } = api.validate(context, schema);
    if (err) return context.reply(err);
    db.add("contacts", data, {}, cb);   // data holds only valid, converted values
}
```

### 2. Config-driven middleware (no per-route code)

`middleware/validate` validates params/query/body automatically and can rate-limit by
the same parameters. Validated values are written back to `context.*` for reuse.

```ini
middleware-validate-params-get,post-accountId-/account/:accountId/* = type:int,strict:true,min:100000,required:true,rate:100
middleware-validate-body-post-login-/login = type:email,max:128,required:true
```

Good for global rules (tenant ids, auth params) without boilerplate.

---

## Helper validators

Quick single-value checks returning the first valid value (or a default):

```js
lib.validNumber(0, "12x", 42);  // 42
lib.validPositive(-1, "10");    // 10
lib.validBool("yes", false);    // false
lib.validVersion("1.2.0", ">=1.0");  // true
```

---

## Notes

- **Empty values are omitted** from `data` (use `dflt` for defaults, `empty: true` to keep them).
- Full option reference is in the JSDoc of `lib/lib/validate.js` (`ValidateOptions`).
