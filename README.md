# StartEquity

Self-hosted, open-source cap table management for startups and small businesses: stakeholders, share classes, option plans, SAFEs, vesting, and every transaction that moves ownership, kept in the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF) so the data stays portable.

**Status: pre-alpha.** The plan is [#2](https://github.com/Start9Labs/start-equity/issues/2). It imports a cap table from an OCF package, shows it as of any date, exports it as an OCF package, and lets stakeholders sign in to see their own holdings, accept their securities and ask to exercise their options, early when the grant allows it. Admins draft and issue securities of every kind, record acceptances made outside the app, retract unaccepted securities, approve or reject exercise requests, terminate stakeholders, stopping their vesting, cancelling unvested awards and starting each option's post-termination exercise window, set a plan's option terms, which new grants start from, and the company's repurchase rights on a plan or a certificate, with different rights for particular kinds of termination such as for cause, and see, priced and dated, the rights each termination opens, record expired options, see each ISO grant's split under the $100,000 limit and when ISO treatment ends after a termination, record transfers, cancellations, repurchases, conversions, exercises and vesting events and reverse a cancellation or repurchase, record stock splits, authorized share, conversion ratio and plan reserve changes and pool returns, add and edit the company's details, stakeholders, stock classes, plans, vesting schedules built from parts (a cliff, upfront vesting, monthly, quarterly or yearly installments, back-weighted years) and valuations, correct an issued security in place, with every change kept in a change log, attach documents to securities, stakeholders and the company, and send agreements to be signed through the company's own [Documenso](https://github.com/documenso/documenso) or [DocuSeal](https://github.com/docusealco/docuseal).

## Run

```sh
docker compose up -d
echo 'a long password' | docker compose exec -T start-equity node build/admin.js admin
```

The second command creates the admin account (`admin [admin|viewer]` sets that user's password and role, and signs them out everywhere). If an active admin or viewer signs in with an email, use that email in place of `admin` to reset their password on the same account. Everyone else is invited from the Users page: admins and viewers see the whole cap table, and a stakeholder invited as a holder sees only their own securities. An admin or viewer who is also a stakeholder is linked to it there, in the invitation or later, for their own equity view. After replacing the cap table, remove the previous holders' accounts and invite them against the new version. Invitations are emailed when the `SMTP_*` variables in `.env.sample` are set; otherwise the admin copies the link. With email set up, a new security ready for acceptance also triggers an email to the stakeholder's linked account. The app listens on `http://127.0.0.1:3000`; put a reverse proxy in front of it. Everything it keeps is in the `data` volume, mounted at `/data`: one SQLite file, so a backup is a copy of the volume taken while it is stopped.

To let people sign in with emailed links, configure SMTP and set `PUBLIC_ORIGIN` to the browser origin recipients use, such as `https://equity.example.com`. Invited people with email sign-ins can then choose to sign in without a password, and password-reset links are emailed too. If either setting is missing, new invitations require a password. If email stops working, an admin can copy a password link from Users for another account, even one without a password.

For single sign-on through an OpenID Connect provider, set `OIDC_*` from [`.env.sample`](.env.sample) and have the provider return the groups claim and a verified email. Register `/_api/auth/sso/callback` on `PUBLIC_ORIGIN` if set, or on the origin people use to sign in otherwise. A reverse proxy must preserve the public `Host` and forward the scheme in `X-Forwarded-Proto`.

Members of the admin and viewer groups sign in with that role; the provider then manages their role, email and password, and everyone else, such as outside investors, signs in by email or password. To move someone back to a password, turn off single sign-on from Users; if the provider is gone, `admin.js` with their sign-in name resets an admin or viewer.

To have holders sign agreements, run Documenso or DocuSeal and connect it on the Agreements page with its address and an API key. Make a template there for each agreement, with a text field for each value, named as that page lists them, and a signature for each signer. Name the holder's signer “Holder”, and give every other signer an email address. Whoever runs StartEquity can name the service in `SIGNING_SERVICE` and `SIGNING_ADDRESS` instead (`.env.sample`), leaving admins only the API key to enter. StartEquity must be able to reach that address, and signers must be able to reach the one the service puts in its links. In Documenso, set each text field's overflow to Auto, so a long value isn't cut off.

When changing `SIGNING_ADDRESS`, keep the same signing installation and its data. StartEquity reuses its template and document IDs, and keeps the signing links it received when each agreement was sent. Keep the public address in those links reachable until the agreements finish. To switch installations, finish or stop open agreements and disconnect before changing the configuration.

## Develop

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
