# Using Schema Validation

Use `lib.validate(input, schema, options)` to select fields, convert their values and check them against rules. Each schema key names an input field. Unknown fields are ignored by default. Use the returned `data` rather than the original input.

```js
const { lib, api } = require("backendjs");

const search = {
    q: { trim: true, max: 128 },
    count: { type: "int", strict: true, min_num: 1, max_num: 100, dflt: 10 },
};

lib.validate({ q: "  Ada  ", count: "5", extra: true }, search);
// { data: { q: "Ada", count: 5 } }
```

**Check `err` before using `data`.** Validation stops at the first error. A field error returns `{ err, data, details }`. `data` may be incomplete, and `details` contains the field options used for validation. For example, `count: "abc"` produces:

```js
// err
{ status: 400, code: "validate", name: "count", message: "count must be a number" }
```

Pass `{ strict: true }` as the third argument to reject unknown fields. This returns only `{ err }` with code `"unknown"`. It does not disable type conversion. On a numeric field, `strict: true` rejects non-numeric input but still accepts numeric strings.

## Common field rules

| Rule | Effect |
| --- | --- |
| `type` | Convert to a type such as `int`, `bool`, `email` or `date`. Omit for strings. |
| `required: true` | Reject a missing or empty result after conversion and filtering. |
| `dflt` | Supply a value when the input is missing or `undefined`. Add `dflt_empty: true` for empty input too. |
| `name` | Save the result under a different key. |
| `trim`, `lower`, `upper` | Remove surrounding whitespace or change case. |
| `min`, `max` | Check string length. Add `trunc: true` to shorten long strings instead of rejecting them. |
| `min_num`, `max_num` | Reject numbers outside the specified range. |
| `regexp`, `values` | Omit a string that fails the pattern or is not in the allowed list. Add `required: true` to reject it. |
| `label`, `errmsg` | Customize the field name or message, for example `errmsg: "@label@ must be at most @max@ characters"`. |

## Validate a list or set

By default, `list` and `set` accept arrays or separated strings such as `"read,write"`. Use field-level `strict` when the client must send an array.

```js
const permissions = {
    roles: {
        type: "list",
        required: true,
        strict: true,
        values: ["reader", "writer", "owner"],
        required_values: ["writer", "owner"],
        max_list: 3,
    },
};
```

- `values` returns an error on not allowed items; `no_value` silently excludes listed items.
- `required_values` requires **at least one** listed item, not all of them. Here, `["reader", "writer"]` passes and `["reader"]` fails. Use `required` as well to reject a missing field.
- `min_list` and `max_list` check the number of items after filtering.

## Validate nested input and partial updates

Use `params` to validate an object or each object in an array. Use `type: "json"` for a JSON string that needs parsing first.

```js
const contact = {
    name: { required: true, trim: true, max: 64 },
    phones: { type: "array", params: { number: { type: "phone", required: true } } },
};

lib.validate({ phones: "clear" }, contact, { existing: true, set_null: "clear" });
// { data: { phones: null } }
```

`existing: true` skips absent fields, including their defaults and required checks. `set_null` converts a matching input directly to `null`, bypassing field validation. Choose a marker only if clients may clear the field.

## Use in API handlers

`api.validate(context, schema, options)` calls `lib.validate` with `context.body` or, if absent, `context.query`. Pass `{ query: true }` to read the query explicitly or `{ params: true }` to validate path parameters.

```js
api.app.get("/contacts", (context) => {
    const { err, data } = api.validate(context, search, { query: true });
    if (err) return context.reply(err);
    listContacts(data, (err, rows) => context.reply(err, rows));
});
```

`api.defaults` supplies missing rules, including a 512-character limit for ordinary strings. Explicit field rules take precedence. To set a default for one route, use the path and field name in the configuration:

```ini
api-defaults-max-/contacts-q = 80
```

This applies only if `q` has no explicit `max`. For checks shared across routes, enable the validation middleware:

```ini
middleware-validate-enable = true
middleware-validate-query-get-accountId-/contacts/* = type:int,strict:true,min_num:1,required:true
```

The middleware replies immediately on error. On success it merges converted values into the request, leaving unrelated fields in place.

See [field options](../../lib/lib/validate.js), [the API wrapper](../../lib/api/util.js) and [validation middleware](../../lib/middleware/validate.js).
