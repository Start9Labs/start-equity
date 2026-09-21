# StartEquity

Self-hosted, open-source cap table management for startups and small businesses: stakeholders, share classes, option plans, SAFEs, vesting, and every transaction that moves ownership, kept in the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF) so the data stays portable.

**Status: pre-alpha.** The plan is [#2](https://github.com/Start9Labs/start-equity/issues/2); nothing is usable yet.

## Run

```sh
docker compose up -d
```

Listens on `http://127.0.0.1:3000`; put a reverse proxy in front of it.

## Develop

See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
