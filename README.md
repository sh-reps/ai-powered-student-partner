# AI-Powered Student Partner

A college community platform for academic information, peer collaboration, shared
resources, and project continuity across student batches.

## Phase-I scope

- Student registration, profiles, and newcomer induction
- Coordinator-managed syllabus, announcements, and events
- Discussion forums and learning-resource sharing
- Project showcase and teammate discovery
- An academic assistant grounded in approved platform content
- Automatic content categorization to improve organization and retrieval

The first implementation should deliver the core platform before AI features. The
chatbot and content analysis are intentionally deferred until there is approved
content to retrieve and a working permissions model.

Out of scope for this release: replacing teachers or coordinators, integration
with official KTU systems, and voice interaction.

## Stack

- Frontend: React, TypeScript, and Vite
- API: Python and FastAPI
- Data/auth: Supabase (PostgreSQL and Supabase Auth)
- AI: not included in the initial setup; use a stub until the team agrees on
  approved knowledge sources and an evaluation set

## Local development

### Frontend

```powershell
cd frontend
npm ci
npm run dev
```

### API

From the repository root in PowerShell:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install -r backend\requirements.txt
uvicorn app.main:app --reload --app-dir backend
```

The API health check is available at `http://127.0.0.1:8000/api/health`; FastAPI
docs are at `http://127.0.0.1:8000/docs`.

## Supabase setup

1. In Supabase Project Settings, copy the project URL and publishable key into
   `frontend/.env.local` using `frontend/.env.example` as the template. Restart
   Vite after changing the file. Do not use the service-role key in the frontend.
2. In the Supabase SQL Editor, run each file in `supabase/migrations` separately
   and in filename order. New accounts receive a student profile and role
   automatically; the later migration also configures private attachment
   storage for syllabus PDFs and announcement posters.
3. Add `http://localhost:5173` to the Supabase Auth redirect URL allowlist.
   The same URL is used for email confirmation and password recovery links.
4. To assign a staff role, find the account UUID under Authentication > Users
   and run the appropriate statement as a project administrator in the SQL
   Editor:

   ```sql
   update public.user_roles
   set role = 'main_coordinator'
   where user_id = 'PASTE-USER-UUID-HERE';
   ```

   Use `student_coordinator` for student coordinators or `teacher` for teachers.
   Multiple main coordinators are supported. A Supabase project administrator
   must grant staff roles with SQL; there is no in-app role assignment. Never
   assign staff roles to an unverified account. Teachers and coordinators can
   publish academic content; cohort and account administration is restricted
   to their respective coordinator roles.

5. Link the Supabase CLI to the project, configure the Edge Function secret,
   and deploy the Edge Functions:

   ```powershell
   supabase link --project-ref YOUR-PROJECT-REF
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=YOUR-SERVICE-ROLE-KEY
   supabase functions deploy delete-user
   supabase functions deploy import-students
   supabase functions deploy sign-in-admission --no-verify-jwt
   supabase functions deploy change-import-password
   ```

   (`supabase/config.toml` also sets `verify_jwt = false` for `sign-in-admission`.)
   Get the service-role key from Supabase Project Settings. Keep it only in
   Supabase secrets—never in `.env.local`, frontend code, or Git. Permanent
   deletion reassigns authored academic records to the acting main coordinator
   and writes an audit entry; reports are retained.

6. In **Authentication > Email Templates > Magic Link** in the Supabase
   Dashboard, include `{{ .Token }}` in the email body (for example:
   `Your Student Partner verification code is: <strong>{{ .Token }}</strong>`).
   Imported students receive this single OTP email when they first sign in with
   the temporary batch password and must verify it alongside choosing a
   personal password before entering the app.

Students and staff can browse KTU-style learning resources organized by batch,
department, semester, and course (`Syllabus`, `Notes`, `PYQ`) and upload study
documents (PDF, Word, PowerPoint, Excel, CSV, TXT, or images up to 20 MB)
stored in the private `resource-files` bucket. Only coordinators and teachers
can add new batches, departments, or courses; students choose from existing
catalog dropdowns and submit uploads for approval. Coordinators and teachers
can attach an optional PDF (up to 10 MB) to a syllabus entry and a JPG, PNG, or
WebP poster (up to 5 MB) to an announcement. Students can submit announcements
for coordinator or teacher approval before publication; announcements support
event dates, registration closing deadlines, event categories, a browse poster
grid, and a unified calendar view. Resources, syllabus PDFs, and announcement
posters are stored in private Supabase Storage buckets and displayed using
temporary signed links.
Student profiles include department, admission year, semester, skills,
interests, optional GitHub/LinkedIn links, and a short bio. Teachers have a
directory profile with department, title, and bio. Profile completion can be
deferred. Student coordinators can preview batch-semester changes and make
audited individual corrections; confidential reports and their optional
evidence are visible only to the reporter and main coordinators.

Each developer needs their own `frontend/.env.local`; it is ignored by Git.
Never commit `.env` files, passwords, or Supabase service-role keys.

## Build phases

1. **Foundation:** repository workflow, app shell, health endpoint, Supabase
   project, and documented roles.
2. **Identity and academic content:** sign-in, student profiles, coordinator
   permissions, syllabus, announcements, and events.
3. **Onboarding and coordination:** profile completion, teacher directory,
   audited cohort updates, confidential reports, main-coordinator controls,
   and CSV/XLSX student import with single-email OTP activation, admission-number
   sign-in, and latest-batch rollback. The in-app walkthrough will be added
   after the feature set stabilizes.
4. **Collaboration:** discussions, resource sharing, project showcase, and
   teammate discovery.
5. **AI prototype:** approved-content retrieval with citations and a clear
   “not found” response; then content categorization.
6. **Evaluation and release:** test questions, correctness measurement, student
   usability/acceptance feedback, fixes, and final documentation/demo.

## Team workflow

- Create GitHub Issues with a user-facing outcome and acceptance criteria before
  starting work.
- Use one branch per issue: `feat/<issue>-short-name` or `fix/<issue>-short-name`.
- Keep changes small. Open a Pull Request to `main`; request one teammate review
  and merge only after the build passes.
- Do not push directly to `main`. Do not commit credentials or real student data.
- For each issue, one person owns the implementation; another reviews it. Rotate
  owners so all four teammates learn the whole stack.

Suggested first rotation:

| Teammate | First responsibility |
| --- | --- |
| 1 | Supabase project, schema draft, and access-role proposal |
| 2 | React app shell and responsive layout |
| 3 | FastAPI routes and API conventions |
| 4 | Requirements, issue board, acceptance criteria, and integration testing |

Swap or pair on these tasks based on interest. Agree on the role and data model
before building authentication or exposing student content.
