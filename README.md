# Ahanex — Unified Healthcare & Campus Platform

Ahanex is the unified healthcare & campus platform (internal code name CHAMS) (Next.js 16, MySQL 8, Tailwind v4, shadcn/ui).

Start with [`CLAUDE.md`](CLAUDE.md) and `doc/`. The active plan is [`doc/plan/phase-1-platform-foundation.md`](doc/plan/phase-1-platform-foundation.md).

## Getting started

```bash
npm install
cp .env.example .env        # fill in DB_* (and SEED_ADMIN_PASSWORD)
npm run db:migrate          # creates the database and applies database/migrations/*.sql
npm run db:seed             # organization, campus, permissions, roles, first admin
npm run dev                 # http://localhost:3000  -> sign in as the seeded admin
```

The seeded admin must change the password at first login. Scripts: `dev`, `build`, `start`, `lint`, `db:migrate`, `db:seed`.
