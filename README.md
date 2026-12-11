# StartEquity

Self-hosted, open-source cap table management for startups and small businesses: stakeholders, share classes, option plans, SAFEs, vesting, and every transaction that moves ownership, kept in the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF) so the data stays portable.

**Status: pre-alpha.** The plan is [#2](https://github.com/Start9Labs/start-equity/issues/2). It imports a cap table from a Pulley export, reconciled against every figure the export reports, or from an OCF package, shows it as of any date, and exports it as an OCF package; recording new transactions is not built yet.

## Run

```sh
docker compose up -d
echo 'a long password' | docker compose exec -T start-equity node build/admin.js admin
```

The second command creates the admin account (`admin [admin|viewer]` sets any user's password and role, and signs that user out everywhere). The app listens on `http://127.0.0.1:3000`; put a reverse proxy in front of it. Everything it keeps is in the `data` volume, mounted at `/data`: one SQLite file, so a backup is a copy of the volume taken while it is stopped.

## Develop

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
