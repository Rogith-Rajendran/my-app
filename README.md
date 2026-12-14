# Student Attendance Management

React and Vite frontend with an Express API backed by PostgreSQL. Student records and attendance changes are stored in PostgreSQL.

## Setup

1. PostgreSQL 19 is configured for a private project-local cluster in `.attendance-pgdata` on port 5433. The app's `.env` contains a generated local password and is ignored by git.
2. Install dependencies with `npm install`.
3. Start the local database with `npm run db:start`, then create the app database with `npm run db:create`.
4. Start the API in one terminal with `npm run server`. On startup, it creates the `students` table if needed.
5. Start the frontend in another terminal with `npm run dev` and open the local URL Vite prints.

Stop the project-local database with `npm run db:stop`. Its data remains in `.attendance-pgdata` between runs. The separate PostgreSQL service already on this machine is not modified.

To load the demo roster, run `psql -d student_attendance -f server/seed.sql` after the API has created the table. The seed is optional and safe to run more than once.

The Vite development server forwards `/api` requests to the API on port 3001. Set `PORT` in `.env` to change the API port and update the proxy target in `vite.config.js` to match.
