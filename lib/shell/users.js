/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const { api, lib, sendmail, shell } = require('../modules');

shell.help.push(
    "-user-add login LOGIN secret SECRET [name NAME] [type TYPE] ... - add a new user record for session access",
    "-user-update login LOGIN [name NAME] [type TYPE] ... - update existing user record",
    "-user-del ID|LOGIN... - delete a user record",
    "-user-get ID|LOGIN ... - show user records",
    "-user-session [-age MS] ID|LOGIN... - generate new sessions for users, expire old onces",
    "-user-secret secret ... - hash given plaintext secret",
    "-user-send-mfa [-subject S] [-text T] ID|LOGIN ID|LOGIN... - send MFA code via email"
);

shell.commands.userSession = async function(_options)
{
    const opts = shell.getArgs();
    opts.nocookie = true;

    const logins = shell.getQueryList();
    for (const login of logins) {
        const { err, user } = await api.users.aget(login);
        if (!user) {
            if (err) console.log(login, "ERROR", err.message);
            continue;
        }
        const context = new api.RequestContext();
        const s = await api.users.acreateSession(context, user, opts);
        if (s.err) {
            console.log(login, "ERROR", s.err.message);
            continue;
        }
        console.log(login, context.session.exp, context.session.value);
    }
    shell.exit();
}

shell.commands.userSendMfa = function(_options)
{
    const opts = shell.getArgs();

    const subject = opts.subject || "Your Verification Code";

    lib.forEverySeries(process.argv.slice(2).filter((x) => (x[0] !== "-")), async (login, next) => {
        const { user } = await api.users.aget(login);
        if (!user) return next();
        const code = api.users.prepareMFA(user);
        await api.users.aupdate({ login: user.login, mfa_code: user.mfa_code });
        const text = opts.text ? lib.sprintf(opts.text, code) : `Your verification code is ${code}`;
        sendmail.send({ to: user.login, subject, text }, next);
    }, shell.exit);
}

shell.commands.userSecret = function(_options)
{
    lib.forEachSeries(process.argv.slice(2).filter((x) => (x[0] !== "-")), async (pw, next) => {
        const { err, secret } = await lib.aprepareSecret(pw);
        console.log(secret || err);
        next();
    }, shell.exit);
}

// Show user records by id or login
shell.commands.userGet = function(_options)
{
    lib.forEachSeries(process.argv.slice(2).filter((x) => (x[0] !== "-")), function(login, next) {
        api.users.get(login, (_err, row) => {
            if (row) shell.jsonFormat(row);
            next();
        });
    }, shell.exit);
}

// Add a user login
shell.commands.userAdd = async function(_options)
{
    const query = shell.getQuery();
    const opts = shell.getArgs();

    if (query.secret) {
        const { err, secret } = await lib.aprepareSecret(query.secret);
        if (!err) query.secret = secret;
    }

    if (query.totp_secret) {
        api.users.prepareTOTP(query);
    }

    api.users.add(query, Object.assign(opts, { isInternal: 1 }), (err, row) => {
        shell.exit(err, !err ? row?.id : "")
    });
}

// Update a user login
shell.commands.userUpdate = async function(_options)
{
    const query = shell.getQuery();

    if (query.secret) {
        const { err, secret } = await lib.aprepareSecret(query.secret);
        if (!err) query.secret = secret;
    }

    api.users.update(query, Object.assign(shell.getArgs(), { isInternal: 1 }), shell.exit);
}

// Delete a user login
shell.commands.userDel = function(_options)
{
    lib.forEachSeries(process.argv.slice(2).filter((x) => (x[0] !== "-")), (login, next) => {
        api.users.del(login, next);
    }, shell.exit);
}
