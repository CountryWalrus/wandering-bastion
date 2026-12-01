# Wandering Bastion Ledger

The Jobseekers' war wagon Bastion tracker for the Theleria campaign. A static page (GitHub Pages) with shared state in Supabase (`public.wagon_docs`).

- `index.html` – the ledger page
- `supa-db.js` – small Supabase-backed store the page reads and writes in real time

The DM password is checked in the browser against a SHA-256 hash, so it's a light lock, not real security. Every change is kept in `wagon_docs_history` for 60 days so anything can be rolled back.
