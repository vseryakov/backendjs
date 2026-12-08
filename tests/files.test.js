//
// To run against MinIO:
//
// BKJS_ROLES=minio node --test tests/s3mock.test.js
// BKJS_ROLES=minio node --test tests/files.test.js
//

const { it, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { api, app, files, lib } = require("../");
const { astart, astop, acheckAccess } = require("./utils");
const fs = require("node:fs");

describe('Files tests', async () => {

    before(async () => {

        app.addModule({
            name: "files.test",

            configureMiddleware(options, callback) {
                api.app.post("/upload/", (context) => {
                    files.upload(context, "file", { keep_name: true, name: "files2.txt" }, (err) => {
                        context.reply(err);
                    });
                });
                api.app.post("/putfile/", async (context) => {
                    const { err } = await files.astore(Buffer.from(context.body), "putfile.html");
                    context.reply(err)
                });
                api.app.get("/retry/", async (context) => {
                    await lib.sleep(100);
                    context.send(["3", "4", "5"].includes(context.query.t) ? 500 : 200);
                });
                api.app.get("/sendfile/", async (context) => {
                    files.send(context, "send.txt");
                });
                api.app.get("/sendfileatt/", async (context) => {
                    files.send(context, "send.txt", { attachment: "send.txt" });
                });
                api.app.get("/sendmissing/", async (context) => {
                    files.send(context, "nope.txt");
                });
                api.app.get("/sendinvalid/", async (context) => {
                    files.send(context, "../secret.txt");
                });
                callback();
            }
        });

        await astart({ api: 1, nodb: 1, noipc: 1 })
    });

    after(async () => {
        await astop();
    });

    it('normalize tests', async () => {
        let result = lib.sanitizePath('/image.png');
        assert.strictEqual(result, '/image.png');

        result = lib.sanitizePath('/.././image.png');
        assert.strictEqual(result, 'image.png');

        result = lib.sanitizePath("/usr/www/root", "../%2e%2e//../etc/......./\r\necho/./pas\1swd\00.0\x00.exe")
        assert.strictEqual(result, '/usr/www/root/2e2e/etc/......./echo/passwd.0.exe');


        result = lib.validatePath('/image.png');
        assert.strictEqual(result, '/image.png');

        result = lib.validatePath('/.././image.png');
        assert.strictEqual(result, undefined);

        result = lib.validatePath("/usr/www/root", "../%2e%2e//../etc/......./\r\necho/./pas\1swd\00.0\x00.exe")
        assert.strictEqual(result, undefined);

    });

    await it('files tests', async () => {

        const buf = Buffer.from("files test");
        let rc = await files.astore(buf, "files.txt");
        assert.ok(!rc.err, rc.err?.message);

        rc = await files.aread('files.txt');
        assert.strictEqual(rc.data, "files test");
        assert.strictEqual(rc.stat?.size, 10);

        rc = await files.aread('files.txt', { encoding: "binary" });
        assert.deepStrictEqual(rc.data, Buffer.from("files test"));

        if (!files.default) {
            rc = await lib.afetch("http://127.0.0.1:" + api.port + "/files.txt");
            assert.ok(!rc.err, rc?.err?.message);
            assert.strictEqual(rc.data, "files test");
        }

        rc = await files.adel('dir/files.txt');
        assert.ok(!rc.err);

        rc = await files.alist("", { include: /files.txt/, base: true });
        assert.deepStrictEqual(rc.data, [ "files.txt" ]);

        rc = await files.astore(buf, "dir/files.txt");
        assert.ok(!rc.err, rc?.err?.message);
        assert.ok(rc.data);

        rc = await files.alist("", { include: /files.txt/, depth: 1, strip: true });
        assert.deepStrictEqual(rc.data?.sort(), [ "/dir/files.txt", "/files.txt" ]);

        rc = await files.adel('files.txt');
        assert.ok(!rc.err);

        rc = await files.adel('files2.txt');
        assert.ok(!rc.err);

        if (lib.includes(app.env.roles, "multipart")) {
            rc = await lib.afetch("http://127.0.0.1:" + api.port + "/upload", {
                method: "POST",
                multipart: [ { name: "file", file: "files2.txt", data: buf } ]
            });
            assert.strictEqual(rc.status, 200);
        } else {
            rc = await lib.afetch("http://127.0.0.1:" + api.port + "/upload", {
                method: "POST",
                postdata: { file: buf }
            });
            assert.strictEqual(rc.status, 200);
        }

        rc = await files.aread('files2.txt');
        assert.strictEqual(rc.data, "files test");

        rc = await lib.afetch("http://127.0.0.1:" + api.port + "/putfile", {
            postfile: __dirname + "/render.html"
        });
        assert.strictEqual(rc.status, 200);

        rc = await files.aread('putfile.html');
        assert.strictEqual(rc.data, "render.html");

        if (!files.default) {
            rc = await lib.afetch("http://127.0.0.1:" + api.port + "/lib.test.js", {
                stream: fs.createWriteStream(files.file.root + "/lib.test.js", { highWaterMark: 100 })
            });
            assert.strictEqual(rc.status, 200);
        }

    });

    await it('fetch retry logic', async () => {
        let rc = await lib.afetch("http://127.0.0.1:" + api.port + "/retry?t=1");
        assert.strictEqual(rc.status, 200);

        rc = await lib.afetch("http://127.0.0.1:" + api.port + "/retry?t=2", { httpTimeout: 50 });
        assert.strictEqual(rc.status, 529);

        rc = await lib.afetch("http://127.0.0.1:" + api.port + "/retry?t=3", {
            retryCount: 1,
            retryTimeut: 100,
            retryOnError: true
        });
        assert.strictEqual(rc.status, 500);
        assert.strictEqual(rc.request.retryTotal, 1);

        rc = await lib.afetch("http://127.0.0.1:" + api.port + "/retry?t=4", {
            retryCount: 2,
            retryTimeut: 100,
            retryOnError: function() {
                var t = parseInt(this.url.at(-1)) + 1;
                this.url = this.url.slice(0, -1) + t;
                return true;
            }
        });
        assert.strictEqual(rc.status, 200);
        assert.strictEqual(rc.request.retryTotal, 2);

        rc = await lib.afetch({
            hostname: "127.0.0.1",
            port: api.port,
            path: "/retry?a=2&t=4",
            retryCount: 2,
            retryTimeut: 100,
            retryOnError: function() {
                var t = parseInt(this.path.at(-1)) + 1;
                this.path = this.path.slice(0, -1) + t;
                return true;
            }
        });
        assert.strictEqual(rc.status, 200);
        assert.strictEqual(rc.request.retryTotal, 2);

    });

    await it('detect mime type', async () => {
        const { data, ext } = await files.adetect("web/img/logo.png");
        assert.strictEqual(data, "image/png");
        assert.strictEqual(ext, "png");
    });

    it('module resolution tests', () => {

        assert.strictEqual(files.getModule("/key", { filesModule: "s3" }).name, "files.s3");
        assert.strictEqual(files.getModule("s3://bucket/key").name, "files.s3");
        assert.strictEqual(files.getModule("s3:/key").name, "files.s3");
        assert.ok([ "files.file", "files.s3" ].includes(files.getModule("/file.txt").name), "unexpected default files module: " + files.getModule("/file.txt").name);

    });

    it('stat tests', async () => {

        await files.astore(Buffer.from("stat file"), "statfile.txt");

        const stat = await new Promise((resolve, reject) => {
            files.stat("statfile.txt", (err, stat) => err ? reject(err) : resolve(stat));
        });
        assert.ok(stat, "stat must be returned");
        assert.strictEqual(stat.size, 9);
        assert.ok(stat.isFile());

        await files.adel("statfile.txt");

        const err = await new Promise((resolve) => {
            files.stat("nope.txt", (e) => resolve(e));
        });
        assert.ok(err, "expected stat error for missing file");

    });

    it('upload options tests', async () => {

        lib.makePathSync("tmp");

        let rc = await files.adetectAndStore(Buffer.from("files test"), "opts.txt", { max_size: 5 });
        assert.ok(rc.err, "expected error for oversized upload");
        assert.strictEqual(rc.err.status, 413);

        rc = await files.adetectAndStore(Buffer.from("files test"), "opts2.txt", { allow_mime: /^text\// });
        assert.ok(!rc.err, rc.err?.message);
        assert.ok(rc.data.file_name.endsWith("opts2.txt"));
        assert.strictEqual(rc.data.file_size, 10);

        rc = await files.aread("opts2.txt");
        assert.strictEqual(rc.data, "files test");

        rc = await files.adetectAndStore(Buffer.from("files test"), "opts3.txt", { allow_mime: /^image\// });
        assert.ok(rc.err);
        assert.strictEqual(rc.err.status, 415);

        await files.adel("opts2.txt");

    });

    it('send tests', async () => {

        await files.astore(Buffer.from("hello send"), "send.txt");

        var etag;
        const config = [
            { get: "/sendfile/", status: 200, resheaders: { "content-type": /(text\/plain|binary\/octet-stream)/ } },
            { get: "/sendfileatt/", status: 200, resheaders: { "content-disposition": /send\.txt/ } },
            { get: "/sendmissing/", status: 404 },
            { get: "/sendinvalid/", status: 403 },
        ];

        // Conditional requests (304) are handled by context.sendFile etag logic, which is only
        // used by the local files module, the S3 proxy streams directly without etag checks.
        if (files.getModule("/send.txt").name !== "files.s3") {
            config.push(
                { get: "/sendfile/", status: 200, postprocess: (c, rc, next) => { etag = rc.resheaders.etag; next(); } },
                { get: "/sendfile/", status: 304, preprocess: (conf, q, next) => { q.headers["if-none-match"] = etag; next(); } },
            );
        }
        await acheckAccess({ config });

        await files.adel("send.txt");

    });

    it('delete missing file tests', async () => {
        const rc = await files.adel("no-such-file.txt");
        assert.ok(!rc.err, "expected no error deleting missing file");
    });
});
