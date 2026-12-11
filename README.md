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
npm install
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

Copy `frontend/.env.example` to `frontend/.env.local` when a Supabase project is
created. Never commit `.env` files, API keys, passwords, or Supabase service-role
keys.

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
