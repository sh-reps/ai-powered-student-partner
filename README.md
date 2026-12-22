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
2. In the Supabase SQL Editor, run the files in `supabase/migrations` in
   filename order. New accounts receive a student profile and role
   automatically; the later migration also configures private attachment
   storage for syllabus PDFs and announcement posters.
3. Add `http://localhost:5173` to the Supabase Auth redirect URL allowlist for
   local email confirmation.
4. To grant coordinator access, find the account UUID under Authentication >
   Users and run this as a project administrator in the SQL Editor:

   ```sql
   update public.user_roles
   set role = 'coordinator'
   where user_id = 'PASTE-USER-UUID-HERE';
   ```

   Authenticated users cannot assign or change roles themselves. Row-level
   security allows students to read academic content, while only coordinators
   can create, edit, or delete it.

Coordinators can attach an optional PDF (up to 10 MB) to a syllabus entry or a
JPG, PNG, or WebP poster (up to 5 MB) to an announcement. Files are stored in a
private Supabase Storage bucket and displayed using temporary signed links.

## Resources module

The Resources section organizes PDFs by batch (2019 or 2024), department,
semester, and course. Each course has Syllabus, Notes, and PYQ tabs. Use the
search field to find a course by code or name. Departments and courses are
added to the catalog when a resource is first uploaded for them.

Run `supabase/migrations/202612220001_resources.sql` in the Supabase SQL Editor
after the existing migrations. Resource PDFs are private, limited to 10 MB, and
stored in the `resource-files` bucket. Students' uploads remain pending until a
coordinator approves them; students can see their own upload status and any
rejection reason under **My uploads**. Coordinators can publish directly, review
pending requests, and edit or delete resources.

### Test as a student

1. Sign in with a student account and open **Resources**.
2. Upload a PDF with a batch, department, semester, course code, subject name,
   resource type, and title. Confirm it appears under **My uploads** with
   **pending** status and is not shown in the public course tabs.
3. Sign in as a different student in a separate browser session. Confirm the
   first student's pending upload does not appear in **Browse** or **My uploads**.
   The private storage policy also prevents the second student from creating a
   signed link for that pending PDF.

### Test as a coordinator

1. Promote a test account from the Supabase SQL Editor:

   ```sql
   update public.user_roles
   set role = 'coordinator'
   where user_id = 'PASTE-TEST-USER-UUID-HERE';
   ```

2. Sign in with that account, open **Resources**, and check the count in
   **Pending requests**. Open a request to preview its PDF, then approve it or
   reject it with a reason.
3. Confirm an approved PDF is visible to students, while a rejected resource
   shows its reason to its uploader. Upload another PDF as coordinator and
   confirm it is approved immediately; test editing and deleting a resource.

Each developer needs their own `frontend/.env.local`; it is ignored by Git.
Never commit `.env` files, passwords, or Supabase service-role keys.

## Build phases

1. **Foundation:** repository workflow, app shell, health endpoint, Supabase
   project, and documented roles.
2. **Identity and academic content:** sign-in, student profiles, coordinator
   permissions, syllabus, announcements, and events.
3. **Collaboration:** discussions, resource sharing, project showcase, and
   teammate discovery.
4. **AI prototype:** approved-content retrieval with citations and a clear
   “not found” response; then content categorization.
5. **Evaluation and release:** test questions, correctness measurement, student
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
