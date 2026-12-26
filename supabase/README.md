# Autorecruiter — Database Setup

## Current application runtime

The application uses the Express API and MySQL. The SQL files under `supabase/migrations/` are retained as legacy Supabase schema files; the current application does not connect to Supabase or use those migrations.

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env`.
3. Run `npm run db:setup` in an interactive terminal. It creates the local MySQL database and restricted application account, then saves local settings to `.env`.
4. Start the API and frontend with `npm run dev`. The API initializes its schema from `server/schema.sql`.

## Production environment

Configure the MySQL connection, trusted TLS settings, and browser origins for the deployment. Set:

- `NODE_ENV=production`
- `PORTAL_JWT_SECRET` to a random secret of at least 32 characters
- `CORS_ORIGINS` to the production frontend origins
- `SEED_DEMO=false` to keep demo accounts and records out of production

The server refuses to start in production when `PORTAL_JWT_SECRET` is missing or too short. Never deploy `.env` or upload live database files or backups to source control.

## Candidate Pool Upload

Admins can upload `.xlsx`, `.xls`, or `.csv` candidate sheets from **Pools → Upload Candidate Leads to Central Pool**. Candidate name and phone are required; Candidate ID is stored when present but may be blank if the source export does not provide one. Job ID maps leads to an open role created by a Team Lead; if the sheet has no Job ID, select the open role during upload. Application ID is stored separately and is not used as a Job ID. Email, city, area, education, language, current role, experience, stage, status, AI call summary, last updated, and Q1–Q7 answers are optional. The importer looks across sheets and rows, ignores blank rows and unknown columns, and maps recognized headers regardless of column order. Uploaded leads stay in that job’s pool. Recruiters assigned to the same Job ID request batches from that mapped pool; each lead is assigned to one recruiter to prevent duplicate calls. Confirm candidate consent before uploading.

Recruiters must be assigned to an open job before requesting a batch. The API matches each lead against that job's minimum education (for example, a 12th-pass minimum accepts 12th-pass, diploma, and graduate records). It does not fill a batch with candidates below the requirement. Experience is stored and shown to recruiters; it is not currently used as a matching condition.

Team Leads enter the client/platform Job ID when posting each role; IDs must be unique. Team Leads request recruiters separately for each open JD. Assignment matches by language only: if a JD lists required languages, a recruiter must speak at least one; if none are listed, any available recruiter can match. City does not restrict assignment. A shortfall is reported rather than filled with non-matching recruiters, and repeat requests can top up the same JD.

To let one Team Lead manage multiple clients, create one client team per client under **Admin → Clients & Openings**, then assign the same Team Lead to each team. The Team Lead can switch client-team views in one dashboard. Recruiters remain in a shared pool and can only be assigned to one team at a time.

Recruiters can submit personal referrals only after being assigned to an active team. This restriction is enforced in both the recruiter interface and the referral API.

The recruiter **JDs** tab lists open roles for the recruiter’s assigned client team. It refreshes periodically after team or JD changes, and each referral is tied to an open JD belonging to that team’s client.
