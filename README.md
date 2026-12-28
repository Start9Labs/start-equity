# StartEquity

Self-hosted, open-source cap table management for startups and small businesses: stakeholders, share classes, option plans, SAFEs, vesting, and every transaction that moves ownership, kept in the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF) so the data stays portable.

**Status: pre-alpha.** The plan is [#2](https://github.com/Start9Labs/start-equity/issues/2). It imports a cap table from an OCF package, shows it as of any date, exports it as an OCF package, and lets stakeholders sign in to see their own holdings, accept their securities and ask to exercise their options, early when the grant allows it. Admins draft securities of every kind, get the board's approval of them and issue them, record acceptances made outside the app, retract unaccepted securities, approve or reject exercise requests, terminate stakeholders, stopping their vesting, cancelling unvested awards and starting each option's post-termination exercise window, set a plan's option terms, which new grants start from, and the company's repurchase rights on a plan or a certificate, with different rights for particular kinds of termination such as for cause, and see, priced and dated, the rights each termination opens, record expired options, see each ISO grant's split under the $100,000 limit and when ISO treatment ends after a termination, record transfers, cancellations, repurchases, conversions, exercises and vesting events and reverse a cancellation or repurchase, record stock splits, authorized share, conversion ratio and plan reserve changes and pool returns, add and edit the company's details, stakeholders, stock classes, plans, vesting schedules built from parts (a cliff, upfront vesting, monthly, quarterly or yearly installments, back-weighted years) and valuations, correct an issued security in place, with every change kept in a change log, attach documents to securities, stakeholders and the company, and send agreements to be signed through the company's own [Documenso](https://github.com/documenso/documenso) or [DocuSeal](https://github.com/docusealco/docuseal).

## Run

```sh
docker compose up -d
echo 'a long password' | docker compose exec -T start-equity node build/admin.js admin
```

The second command creates the admin account (`admin [admin|viewer]` sets that user's password and role, and signs them out everywhere). If an active admin or viewer signs in with an email, use that email in place of `admin` to reset their password on the same account. Everyone else is invited from the Users page: admins and viewers see the whole cap table, and a stakeholder invited as a holder sees only their own securities. An admin or viewer who is also a stakeholder is linked to it there, in the invitation or later, for their own equity view. After replacing the cap table, remove the previous holders' accounts and invite them against the new version. Invitations are emailed when the `SMTP_*` variables in `.env.sample` are set; otherwise the admin copies the link. With email set up, a new security ready for acceptance also triggers an email to the stakeholder's linked account. The app listens on `http://127.0.0.1:3000`; put a reverse proxy in front of it. Served over HTTPS, it can be installed as an app from the browser. Everything it keeps is in the `data` volume, mounted at `/data`: one SQLite file, so a backup is a copy of the volume taken while it is stopped.

To let people sign in with emailed links, configure SMTP and set `PUBLIC_ORIGIN` to the browser origin recipients use, such as `https://equity.example.com`. Invited people with email sign-ins can then choose to sign in without a password, and password-reset links are emailed too. If either setting is missing, new invitations require a password. If email stops working, an admin can copy a password link from Users for another account, even one without a password.

For single sign-on through an OpenID Connect provider, set `OIDC_*` from [`.env.sample`](.env.sample) and have the provider return the groups claim and a verified email. Register `/_api/auth/sso/callback` on `PUBLIC_ORIGIN` if set, or on the origin people use to sign in otherwise. A reverse proxy must preserve the public `Host` and forward the scheme in `X-Forwarded-Proto`.

Members of the admin and viewer groups sign in with that role; the provider then manages their role, email and password, and everyone else, such as outside investors, signs in by email or password. To move someone back to a password, turn off single sign-on from Users; if the provider is gone, `admin.js` with their sign-in name resets an admin or viewer.

To have holders sign agreements, run Documenso or DocuSeal and connect it on the Templates page with its address and an API key. Make a template there for each agreement, with a text field for each value, named as that page lists them, and a signature for each signer. Name the holder's signer “Holder”, and give every other signer an email address. Whoever runs StartEquity can set the service, its address and its key in the environment instead (`SIGNING_*` in `.env.sample`), and nobody connects it in the app. StartEquity must be able to reach that address, and signers must be able to reach the one the service puts in its links. In Documenso, set each text field's overflow to Auto, so a long value isn't cut off.

To have the board approve drafts by written consent, make a template there with a signer for each director, each with their own email address and a required signature field, and a full-page text field named "Grants". StartEquity lists one grant per line in it. Everyone the template names must sign. With SMTP set up, StartEquity emails each of them their link; an admin can always copy the links from Drafts. The signed consent is kept as a company document, which holders can't see.

A change to a signed security takes effect when it is saved, and the security shows that its signed agreement no longer matches. To have the change signed, make an amendment template with a required text field named “Changes”. It lists each changed term as signed, as it is now, and when it took effect. A field named “Effective date” shows the day the changes took effect; when they took effect on different days, only “Changes” can say so.

To offer only some of the service's templates, put them in a folder there named “StartEquity”. The folder limits what admins can pick, not what the API key can reach: a DocuSeal key acts as an admin, and a Documenso key reaches its whole team, so give StartEquity a team of its own there to keep other documents out of reach.

Keep the address the service puts in its links reachable until the agreements sent with it finish. When the environment names another installation, StartEquity finishes or stops the open agreements at the old one before it switches; an admin can give those up on the Templates page. If the old one is gone or has moved, say so in `SIGNING_OTHERS`, so its old address isn't called. Give a fresh DocuSeal installation a different API key before routing the old address to it. DocuSeal accepts a cancellation by number only, even though StartEquity checks the record first.

If upgrading from 0.1.23 with `SIGNING_SERVICE` and `SIGNING_ADDRESS` set, add `SIGNING_API_KEY` before starting 0.1.24. Use the key already connected to keep existing templates and agreements; the old connection did not store its address. Rotate the key after the first start.

Before upgrading from 0.1.23 or 0.1.24 to 0.1.25, finish or stop open agreements on their original DocuSeal installation and wait until StartEquity has none open. StartEquity cannot verify their old IDs after upgrading. If already upgraded, check their outcome in DocuSeal and stop any old agreements that should no longer be signed there. For a host-configured service, choose **Give up open agreements** on the Templates page if any old agreements are still stuck. For a manually configured service, choose **Disconnect** and reconnect it. Record verified signatures manually and reselect templates in plans and drafts. Signed PDFs already attached in StartEquity stay attached. Documenso needs no change.

## Develop

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
