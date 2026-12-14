# StartEquity

Self-hosted, open-source cap table management for startups and small businesses: stakeholders, share classes, option plans, SAFEs, vesting, and every transaction that moves ownership, kept in the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF) so the data stays portable.

**Status: pre-alpha.** The plan is [#2](https://github.com/Start9Labs/start-equity/issues/2). It imports a cap table from a Pulley export, reconciled against every figure the export reports, or from an OCF package, shows it as of any date, exports it as an OCF package, and lets stakeholders sign in to see their own holdings, accept their securities and ask to exercise their options. Admins draft and issue securities of every kind, record acceptances made outside the app, retract unaccepted securities, approve or reject exercise requests, terminate stakeholders, cancelling unvested awards and starting each option's post-termination exercise window, record expired options, see each ISO grant's split under the $100,000 limit and when ISO treatment ends after a termination, record transfers, cancellations, repurchases, conversions, exercises and vesting events and reverse a cancellation or repurchase, record stock splits, authorized share, conversion ratio and plan reserve changes and pool returns, add and edit the company's details, stakeholders, stock classes, plans, vesting terms and valuations, correct an issued security in place, with every change kept in a change log, and attach documents to securities, stakeholders and the company.

## Run

```sh
docker compose up -d
echo 'a long password' | docker compose exec -T start-equity node build/admin.js admin
```

The second command creates the admin account (`admin [admin|viewer]` sets that user's password and role, and signs them out everywhere). If an active admin or viewer signs in with an email, use that email in place of `admin` to reset their password on the same account. Everyone else is invited from the Users page: admins and viewers see the whole cap table, and a stakeholder invited as a holder sees only their own securities. After replacing the cap table, remove the previous holders' accounts and invite them against the new version. Invitations are emailed when the `SMTP_*` variables in `.env.sample` are set; otherwise the admin copies the link. The app listens on `http://127.0.0.1:3000`; put a reverse proxy in front of it. Everything it keeps is in the `data` volume, mounted at `/data`: one SQLite file, so a backup is a copy of the volume taken while it is stopped.

To email password-reset links, configure SMTP and set `PUBLIC_ORIGIN` to the browser origin recipients use, such as `https://equity.example.com`. If either setting is missing, admins can still copy a reset link from Users and give it to the account owner.

For OpenID Connect, set `OIDC_*` from [`.env.sample`](.env.sample) in `.env` and register `/_api/auth/sso/callback` on the StartEquity origin with the provider. Register a confidential client with `client_secret_basic`, or set `OIDC_TOKEN_ENDPOINT_AUTH_METHOD=client_secret_post` if the registration uses POST. Configure the provider to return the configured groups claim and, for linking an existing account, a verified email. Password sign-in remains available to unlinked accounts.

Optional SCIM provisioning supports clients that list and send full Users and Groups resources with `externalId` equal to the OIDC subject for each user. A provider that requires filters, PATCH or a separate subject mapping needs an adapter; plain OIDC sign-in does not need SCIM.

To move an account to another provider, turn off single sign-on from Users while the old grant is still available. The new provider can then link the account by verifying the same email. To recover a staff account after the old grants are gone, run `admin.js` with its exact sign-in (including `sso:…` for an account without verified email) and the local role to grant.

## Develop

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
