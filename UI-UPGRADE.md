# Neuro Transformers UI upgrade

Run `npm ci`, then `npm run dev`. Use the original environment configuration as needed. The existing backend, role permissions and recruitment workflows are unchanged. This source archive excludes the original SQLite database, logs, Git history, local Devin configuration and installed dependencies. To retain existing records, back up and retain your original server/data directory; do not replace it with an empty directory. Do not deploy demo credentials in production.

Changed: src/index.css, DashboardShell.tsx, RecruiterDashboard.tsx. Shared welcome banner, compact density preference, role-aware navigation search (Ctrl/Cmd+K), batch progress ring and completion celebration. No new dependencies. Existing dark sidebar retained; full dark mode not implemented.
