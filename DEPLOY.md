# Deploying Krikbuzz Live

## 1. Backend + Postgres on Render (via `render.yaml` Blueprint)

1. Push your repository to GitHub/GitLab.
2. In the Render dashboard, click **New + -> Blueprint** and select your repository.
3. Render reads [`render.yaml`](./render.yaml) at the repo root and provisions:
   - **`krikbuzz-db`**: Managed PostgreSQL 16 (free plan).
   - **`krikbuzz-live-api`**: Node web service (`rootDir: server`) with:
     - **Build command**: `npm install && npx prisma generate && npm run build && npx prisma migrate deploy` (runs migrations at the end of the build step before the service starts — Render's free tier does not support `preDeployCommand`; **caveat:** if a migration fails, the entire build fails rather than separating build vs. migration failure as on a paid plan)
     - **Start command**: `npm run start` (`node dist/index.js`)
     - **Health check**: `/api/health`
4. When prompted by Render for the `sync: false` environment variables, set:
   - `CORS_ORIGIN`: Your deployed frontend origin (e.g. `https://krikbuzz-live.vercel.app`, or comma-separated `https://krikbuzz-live.vercel.app,http://localhost:5173` during testing).
   - `JWT_SECRET`: A long random secret string.
   - `GEMINI_API_KEY`: Your Gemini API key.
   - `GROQ_API_KEY`: Your Groq API key (fallback).
   - (`DATABASE_URL`, `PORT`, `NODE_ENV=production`, and `JWT_EXPIRES_IN=7d` are wired automatically.)
5. **One-time seed (run once after first deploy only — do NOT auto-run on every deploy):**
   Render's free tier does not include Shell or One-Off Jobs access, so the repository includes a **temporary** admin-only endpoint (`POST /api/admin/seed-demo-match`) to seed `"demo"` in production. **Delete this route immediately after one successful production use.**

   Trigger it once with a valid `ADMIN` JWT:
   ```powershell
   # PowerShell
   Invoke-RestMethod -Method Post `
     -Uri "https://<your-render-service>.onrender.com/api/admin/seed-demo-match" `
     -Headers @{ Authorization = "Bearer <YOUR_ADMIN_JWT>" }
   ```
   Or with `curl`:
   ```bash
   curl -X POST https://<your-render-service>.onrender.com/api/admin/seed-demo-match \
     -H "Authorization: Bearer <YOUR_ADMIN_JWT>"
   ```
   (For local dev or if you have direct `DATABASE_URL` access, `npx prisma db seed` runs the same upsert.) Running it only once ensures future redeploys never reset accumulated match data.

## 2. Frontend on Vercel (or Netlify)

1. In Vercel, click **Add New -> Project** and import the same repository.
2. Set **Root Directory** to `web`.
3. Confirm build settings:
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Add **Environment Variables** pointing to your live Render backend URL:
   - `VITE_API_URL=https://<your-render-service>.onrender.com`
   - `VITE_WS_URL=wss://<your-render-service>.onrender.com`
5. Deploy, then copy the resulting Vercel URL into `CORS_ORIGIN` on Render.
6. *Note on SPA routing:* Krikbuzz Live is a single-page view at `/` using `#match-centre`, `#predictions`, and `#fan-room` anchor links (no client-side router), so no `vercel.json` or `netlify.toml` rewrite file is needed.

## 3. REQUIRED Before Evaluation: Prevent Render Free-Tier Spin-Down

Render's free web service tier spins down after **15 minutes** without inbound HTTP traffic, which would stop the background `"demo"` simulator and introduce cold-start delays during evaluation.

- Register `https://<your-render-service>.onrender.com/api/health` on a free uptime monitor (e.g. **UptimeRobot** or **cron-job.org**) with an HTTP GET ping every **10–14 minutes**.
- **This step is required before evaluation**, not optional.

## 4. Free Postgres Expiration Note

Render's free managed Postgres instances expire **90 days** after creation. This does not affect hackathon/evaluation timelines, but for long-term production use you would upgrade to a paid Postgres plan or external managed Postgres.
