import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import type {
  Announcement,
  AppRole,
  CampusEvent,
  Profile,
  SyllabusEntry,
} from '../lib/database.types'
import type { AppSupabaseClient } from '../lib/supabase'

type DashboardProps = {
  client: AppSupabaseClient
  user: User
}

type TabKey = 'overview' | 'syllabus' | 'announcements' | 'events' | 'profile'
type ContentTab = Extract<TabKey, 'syllabus' | 'announcements' | 'events'>
type Notice = { kind: 'success' | 'error'; text: string }

type ContentDraft = {
  semester: string
  subject_code: string
  subject_name: string
  title: string
  content: string
  body: string
  details: string
  starts_at: string
  ends_at: string
  location: string
}

const emptyDraft: ContentDraft = {
  semester: '',
  subject_code: '',
  subject_name: '',
  title: '',
  content: '',
  body: '',
  details: '',
  starts_at: '',
  ends_at: '',
  location: '',
}

const navigation: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'syllabus', label: 'Syllabus' },
  { key: 'announcements', label: 'Announcements' },
  { key: 'events', label: 'Events' },
  { key: 'profile', label: 'My profile' },
]

function formatDate(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function localDateTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
}

function Dashboard({ client, user }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabKey>('overview')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [role, setRole] = useState<AppRole>('student')
  const [syllabus, setSyllabus] = useState<SyllabusEntry[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [events, setEvents] = useState<CampusEvent[]>([])
  const [upcomingEvents, setUpcomingEvents] = useState<CampusEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [profileForm, setProfileForm] = useState({
    full_name: '',
    department: '',
    semester: '',
    bio: '',
  })
  const [draft, setDraft] = useState<ContentDraft>(emptyDraft)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadData = useCallback(async () => {
    try {
      const eventCutoff = new Date().toISOString()
      const [
        profileResult,
        roleResult,
        syllabusResult,
        announcementsResult,
        eventsResult,
      ] = await Promise.all([
        client.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle(),
        client.from('syllabus_entries').select('*').order('semester').order('subject_code'),
        client.from('announcements').select('*').order('published_at', { ascending: false }),
        client.from('events').select('*').order('starts_at'),
      ])

      const errors = [
        profileResult.error,
        roleResult.error,
        syllabusResult.error,
        announcementsResult.error,
        eventsResult.error,
      ].filter((error) => error !== null)

      if (errors.length > 0) {
        setLoadError(errors.map((error) => error.message).join(' · '))
        return
      }

      if (
        !syllabusResult.data ||
        !announcementsResult.data ||
        !eventsResult.data
      ) {
        setLoadError('Supabase returned incomplete academic content data. Try again.')
        return
      }

      if (!profileResult.data) {
        setLoadError(
          'Your profile was not found. Confirm the Phase-I database migration has been applied.',
        )
        return
      }

      setProfile(profileResult.data)
      setProfileForm({
        full_name: profileResult.data.full_name,
        department: profileResult.data.department ?? '',
        semester: profileResult.data.semester?.toString() ?? '',
        bio: profileResult.data.bio,
      })
      if (roleResult.data) {
        setRole(roleResult.data.role)
      } else {
        setRole('student')
        setNotice({
          kind: 'error',
          text: 'Your account role could not be loaded. You have student access until an administrator checks the account.',
        })
      }
      setSyllabus(syllabusResult.data)
      setAnnouncements(announcementsResult.data)
      setEvents(eventsResult.data)
      setUpcomingEvents(
        eventsResult.data.filter(
          (item) => new Date(item.starts_at).getTime() >= new Date(eventCutoff).getTime(),
        ),
      )
    } catch (requestError) {
      setLoadError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not load your account data.',
      )
    } finally {
      setLoading(false)
    }
  }, [client, user.id])

  useEffect(() => {
    // This effect loads remote Supabase state when the signed-in user changes.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadData()
  }, [loadData])

  async function handleSignOut() {
    setNotice(null)
    try {
      const { error } = await client.auth.signOut()
      if (error) setNotice({ kind: 'error', text: error.message })
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not sign out.',
      })
    }
  }

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setNotice(null)

    const semesterValue = profileForm.semester.trim()
    const semester = semesterValue ? Number(semesterValue) : null
    if (
      semester !== null &&
      (!Number.isInteger(semester) || semester < 1 || semester > 12)
    ) {
      setNotice({ kind: 'error', text: 'Semester must be a whole number from 1 to 12.' })
      setSaving(false)
      return
    }

    try {
      const { data, error } = await client
        .from('profiles')
        .update({
          full_name: profileForm.full_name.trim(),
          department: profileForm.department.trim() || null,
          semester,
          bio: profileForm.bio.trim(),
        })
        .eq('id', user.id)
        .select()
        .single()

      if (error) {
        setNotice({ kind: 'error', text: error.message })
      } else {
        setProfile(data)
        setNotice({ kind: 'success', text: 'Profile saved.' })
      }
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not save your profile.',
      })
    } finally {
      setSaving(false)
    }
  }

  function startSyllabusEdit(entry: SyllabusEntry) {
    setActiveTab('syllabus')
    setEditingId(entry.id)
    setFormOpen(true)
    setDraft({
      ...emptyDraft,
      semester: entry.semester.toString(),
      subject_code: entry.subject_code,
      subject_name: entry.subject_name,
      title: entry.title,
      content: entry.content,
    })
  }

  function startAnnouncementEdit(item: Announcement) {
    setActiveTab('announcements')
    setEditingId(item.id)
    setFormOpen(true)
    setDraft({ ...emptyDraft, title: item.title, body: item.body })
  }

  function startEventEdit(item: CampusEvent) {
    setActiveTab('events')
    setEditingId(item.id)
    setFormOpen(true)
    setDraft({
      ...emptyDraft,
      title: item.title,
      details: item.details,
      starts_at: localDateTime(item.starts_at),
      ends_at: localDateTime(item.ends_at),
      location: item.location ?? '',
    })
  }

  function closeEditor() {
    setFormOpen(false)
    setEditingId(null)
    setDraft(emptyDraft)
  }

  async function handleContentSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isContentTab(activeTab)) return

    setSaving(true)
    setNotice(null)
    let requestError: { message: string } | null = null

    try {
      if (activeTab === 'syllabus') {
        const payload = {
          semester: Number(draft.semester),
          subject_code: draft.subject_code.trim(),
          subject_name: draft.subject_name.trim(),
          title: draft.title.trim(),
          content: draft.content.trim(),
        }
        const result = editingId
          ? await client
              .from('syllabus_entries')
              .update(payload)
              .eq('id', editingId)
              .select('id')
              .maybeSingle()
          : await client
              .from('syllabus_entries')
              .insert({ ...payload, created_by: user.id })
              .select('id')
              .maybeSingle()
        requestError = result.error ?? (!result.data ? { message: 'No syllabus entry was changed. Verify coordinator access and try again.' } : null)
      } else if (activeTab === 'announcements') {
        const payload = { title: draft.title.trim(), body: draft.body.trim() }
        const result = editingId
          ? await client
              .from('announcements')
              .update(payload)
              .eq('id', editingId)
              .select('id')
              .maybeSingle()
          : await client
              .from('announcements')
              .insert({ ...payload, created_by: user.id })
              .select('id')
              .maybeSingle()
        requestError = result.error ?? (!result.data ? { message: 'No announcement was changed. Verify coordinator access and try again.' } : null)
      } else {
        const startsAt = new Date(draft.starts_at)
        const endsAt = draft.ends_at ? new Date(draft.ends_at) : null
        if (
          Number.isNaN(startsAt.getTime()) ||
          (endsAt !== null && Number.isNaN(endsAt.getTime()))
        ) {
          setNotice({ kind: 'error', text: 'Enter valid event start and end times.' })
          return
        }

        const payload = {
          title: draft.title.trim(),
          details: draft.details.trim(),
          starts_at: startsAt.toISOString(),
          ends_at: endsAt?.toISOString() ?? null,
          location: draft.location.trim() || null,
        }
        const result = editingId
          ? await client
              .from('events')
              .update(payload)
              .eq('id', editingId)
              .select('id')
              .maybeSingle()
          : await client
              .from('events')
              .insert({ ...payload, created_by: user.id })
              .select('id')
              .maybeSingle()
        requestError = result.error ?? (!result.data ? { message: 'No event was changed. Verify coordinator access and try again.' } : null)
      }

      if (requestError) {
        setNotice({ kind: 'error', text: requestError.message })
      } else {
        setNotice({
          kind: 'success',
          text: `${activeTab === 'syllabus' ? 'Syllabus entry' : activeTab.slice(0, -1)} ${editingId ? 'updated' : 'published'}.`,
        })
        closeEditor()
        await loadData()
      }
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not save this item.',
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(table: ContentTab, id: string) {
    if (!window.confirm('Delete this item? This cannot be undone.')) return
    setNotice(null)

    try {
      const result =
        table === 'syllabus'
          ? await client.from('syllabus_entries').delete().eq('id', id).select('id').maybeSingle()
          : table === 'announcements'
            ? await client.from('announcements').delete().eq('id', id).select('id').maybeSingle()
            : await client.from('events').delete().eq('id', id).select('id').maybeSingle()

      if (result.error) {
        setNotice({ kind: 'error', text: result.error.message })
      } else if (!result.data) {
        setNotice({
          kind: 'error',
          text: 'No item was deleted. Verify coordinator access and refresh the page.',
        })
      } else {
        setNotice({ kind: 'success', text: 'Item deleted.' })
        await loadData()
      }
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not delete this item.',
      })
    }
  }

  function setDraftField(field: keyof ContentDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  const pageTitle = navigation.find((item) => item.key === activeTab)?.label

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <a className="brand sidebar-brand" href="/" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <p className="sidebar-label">CAMPUS</p>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button
              aria-current={activeTab === item.key ? 'page' : undefined}
              className={`nav-item${activeTab === item.key ? ' nav-item-active' : ''}`}
              key={item.key}
              onClick={() => {
                setActiveTab(item.key)
                setNotice(null)
              }}
              type="button"
            >
              <span className="nav-indicator" aria-hidden="true" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="account-summary">
            <span className="avatar">{profile?.full_name.slice(0, 1).toUpperCase() ?? 'S'}</span>
            <span className="account-copy">
              <strong>{profile?.full_name ?? user.email}</strong>
              <small>{role === 'coordinator' ? 'Coordinator' : 'Student'}</small>
            </span>
          </div>
          <button className="sign-out-button" onClick={handleSignOut} type="button">
            Sign out
          </button>
        </div>
      </aside>

      <main className="workspace">
        <header className="workspace-header">
          <div>
            <p className="eyebrow">Student Partner · Academic hub</p>
            <h1>{pageTitle}</h1>
          </div>
          <span className={`role-chip${role === 'coordinator' ? ' role-chip-coordinator' : ''}`}>
            {role === 'coordinator' ? 'Coordinator access' : 'Student access'}
          </span>
        </header>

        <div className="workspace-content">
          {notice && (
            <p className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
              {notice.text}
            </p>
          )}
          {loadError && (
            <div className="notice notice-error" role="alert">
              <p>{loadError}</p>
              <button
                className="text-button"
                onClick={() => {
                  setLoadError('')
                  void loadData()
                }}
                type="button"
              >
                Try again
              </button>
            </div>
          )}

          {loading ? (
            <p className="empty-state">Loading your campus information…</p>
          ) : !loadError && activeTab === 'overview' ? (
            <Overview
              announcements={announcements}
              events={upcomingEvents}
              profile={profile}
              syllabusCount={syllabus.length}
              onNavigate={setActiveTab}
            />
          ) : !loadError && activeTab === 'profile' ? (
            <ProfilePage
              email={user.email ?? ''}
              form={profileForm}
              saving={saving}
              setForm={setProfileForm}
              onSubmit={handleProfileSave}
            />
          ) : !loadError && isContentTab(activeTab) ? (
            <ContentPage
              activeTab={activeTab}
              announcements={announcements}
              canManage={role === 'coordinator'}
              draft={draft}
              editingId={editingId}
              events={events}
              formOpen={formOpen}
              saving={saving}
              setDraftField={setDraftField}
              startAnnouncementEdit={startAnnouncementEdit}
              startEventEdit={startEventEdit}
              startSyllabusEdit={startSyllabusEdit}
              syllabus={syllabus}
              onCancel={closeEditor}
              onDelete={handleDelete}
              onOpenForm={() => {
                setEditingId(null)
                setDraft(emptyDraft)
                setFormOpen(true)
              }}
              onSubmit={handleContentSave}
            />
          ) : null}
        </div>
      </main>
    </div>
  )
}

function isContentTab(tab: TabKey): tab is ContentTab {
  return tab === 'syllabus' || tab === 'announcements' || tab === 'events'
}

type OverviewProps = {
  announcements: Announcement[]
  events: CampusEvent[]
  profile: Profile | null
  syllabusCount: number
  onNavigate: (tab: TabKey) => void
}

function Overview({
  announcements,
  events,
  profile,
  syllabusCount,
  onNavigate,
}: OverviewProps) {
  return (
    <section className="overview">
      <div className="welcome-panel">
        <div>
          <p className="eyebrow">Your campus, at a glance</p>
          <h2>Welcome, {profile?.full_name ?? 'student'}.</h2>
          <p>
            Find academic information and the latest campus updates here.
          </p>
        </div>
        <span className="welcome-mark" aria-hidden="true">SP</span>
      </div>

      <div className="stat-grid" aria-label="Campus information counts">
        <button className="stat-card" onClick={() => onNavigate('syllabus')} type="button">
          <span className="stat-label">Syllabus entries</span>
          <strong>{syllabusCount}</strong>
          <span className="stat-link">Browse syllabus <span aria-hidden="true">→</span></span>
        </button>
        <button className="stat-card" onClick={() => onNavigate('announcements')} type="button">
          <span className="stat-label">Announcements</span>
          <strong>{announcements.length}</strong>
          <span className="stat-link">View updates <span aria-hidden="true">→</span></span>
        </button>
        <button className="stat-card" onClick={() => onNavigate('events')} type="button">
          <span className="stat-label">Campus events</span>
          <strong>{events.length}</strong>
          <span className="stat-link">See events <span aria-hidden="true">→</span></span>
        </button>
      </div>

      <div className="overview-columns">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Stay informed</p>
              <h2>Latest announcements</h2>
            </div>
            <button className="text-button" onClick={() => onNavigate('announcements')} type="button">
              View all
            </button>
          </div>
          {announcements.length === 0 ? (
            <p className="empty-state">No announcements have been published yet.</p>
          ) : (
            <ul className="compact-list">
              {announcements.slice(0, 3).map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  <span>{formatDate(item.published_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Coming up</p>
              <h2>Campus events</h2>
            </div>
            <button className="text-button" onClick={() => onNavigate('events')} type="button">
              View all
            </button>
          </div>
          {events.length === 0 ? (
            <p className="empty-state">No upcoming events have been added.</p>
          ) : (
            <ul className="compact-list">
              {events.slice(0, 3).map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  <span>{formatDate(item.starts_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  )
}

type ProfilePageProps = {
  email: string
  form: { full_name: string; department: string; semester: string; bio: string }
  saving: boolean
  setForm: (form: ProfilePageProps['form']) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

function ProfilePage({ email, form, saving, setForm, onSubmit }: ProfilePageProps) {
  return (
    <section className="panel profile-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Your information</p>
          <h2>Student profile</h2>
        </div>
      </div>
      <form className="form-grid" onSubmit={onSubmit}>
        <label>
          Full name
          <input
            maxLength={100}
            onChange={(event) => setForm({ ...form, full_name: event.target.value })}
            required
            value={form.full_name}
          />
        </label>
        <label>
          Account email
          <input disabled value={email} />
          <span className="field-hint">Email is managed by your sign-in account.</span>
        </label>
        <label>
          Department
          <input
            maxLength={120}
            onChange={(event) => setForm({ ...form, department: event.target.value })}
            placeholder="For example, Computer Science"
            value={form.department}
          />
        </label>
        <label>
          Current semester
          <input
            max={12}
            min={1}
            onChange={(event) => setForm({ ...form, semester: event.target.value })}
            type="number"
            value={form.semester}
          />
        </label>
        <label className="field-full">
          About me
          <textarea
            maxLength={500}
            onChange={(event) => setForm({ ...form, bio: event.target.value })}
            rows={4}
            value={form.bio}
          />
          <span className="field-hint">{form.bio.length}/500 characters</span>
        </label>
        <div className="field-full">
          <button className="button button-primary" disabled={saving} type="submit">
            {saving ? 'Saving…' : 'Save profile'}
          </button>
        </div>
      </form>
    </section>
  )
}

type ContentPageProps = {
  activeTab: ContentTab
  announcements: Announcement[]
  canManage: boolean
  draft: ContentDraft
  editingId: string | null
  events: CampusEvent[]
  formOpen: boolean
  saving: boolean
  setDraftField: (field: keyof ContentDraft, value: string) => void
  startAnnouncementEdit: (item: Announcement) => void
  startEventEdit: (item: CampusEvent) => void
  startSyllabusEdit: (item: SyllabusEntry) => void
  syllabus: SyllabusEntry[]
  onCancel: () => void
  onDelete: (table: ContentTab, id: string) => void
  onOpenForm: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

function ContentPage({
  activeTab,
  announcements,
  canManage,
  draft,
  editingId,
  events,
  formOpen,
  saving,
  setDraftField,
  startAnnouncementEdit,
  startEventEdit,
  startSyllabusEdit,
  syllabus,
  onCancel,
  onDelete,
  onOpenForm,
  onSubmit,
}: ContentPageProps) {
  const labels = {
    syllabus: { eyebrow: 'Academic reference', title: 'Syllabus' },
    announcements: { eyebrow: 'Campus updates', title: 'Announcements' },
    events: { eyebrow: 'Dates to know', title: 'Events' },
  }[activeTab]
  const isEmpty =
    activeTab === 'syllabus'
      ? syllabus.length === 0
      : activeTab === 'announcements'
        ? announcements.length === 0
        : events.length === 0

  return (
    <section className="content-page">
      <div className="panel-heading content-heading">
        <div>
          <p className="eyebrow">{labels.eyebrow}</p>
          <h2>{labels.title}</h2>
        </div>
        {canManage && (
          <button className="button button-primary" onClick={onOpenForm} type="button">
            Add {activeTab === 'syllabus' ? 'syllabus entry' : activeTab.slice(0, -1)}
          </button>
        )}
      </div>

      {canManage && formOpen && (
        <form className="panel editor-form" onSubmit={onSubmit}>
          <div className="panel-heading">
            <h3>{editingId ? 'Edit item' : 'Add new item'}</h3>
            <button className="text-button" onClick={onCancel} type="button">Cancel</button>
          </div>
          {activeTab === 'syllabus' ? (
            <>
              <div className="form-grid">
                <label>
                  Semester
                  <input
                    max={12}
                    min={1}
                    name="semester"
                    onChange={(event) => setDraftField('semester', event.target.value)}
                    required
                    type="number"
                    value={draft.semester}
                  />
                </label>
                <label>
                  Subject code
                  <input
                    maxLength={30}
                    onChange={(event) => setDraftField('subject_code', event.target.value)}
                    required
                    value={draft.subject_code}
                  />
                </label>
                <label>
                  Subject name
                  <input
                    maxLength={150}
                    onChange={(event) => setDraftField('subject_name', event.target.value)}
                    required
                    value={draft.subject_name}
                  />
                </label>
                <label>
                  Topic or document title
                  <input
                    maxLength={150}
                    onChange={(event) => setDraftField('title', event.target.value)}
                    required
                    value={draft.title}
                  />
                </label>
                <label className="field-full">
                  Syllabus details
                  <textarea
                    maxLength={10000}
                    onChange={(event) => setDraftField('content', event.target.value)}
                    required
                    rows={5}
                    value={draft.content}
                  />
                </label>
              </div>
            </>
          ) : activeTab === 'announcements' ? (
            <div className="form-grid">
              <label className="field-full">
                Title
                <input
                  maxLength={200}
                  onChange={(event) => setDraftField('title', event.target.value)}
                  required
                  value={draft.title}
                />
              </label>
              <label className="field-full">
                Announcement
                <textarea
                  maxLength={10000}
                  onChange={(event) => setDraftField('body', event.target.value)}
                  required
                  rows={5}
                  value={draft.body}
                />
              </label>
            </div>
          ) : (
            <div className="form-grid">
              <label className="field-full">
                Event title
                <input
                  maxLength={200}
                  onChange={(event) => setDraftField('title', event.target.value)}
                  required
                  value={draft.title}
                />
              </label>
              <label>
                Starts at
                <input
                  onChange={(event) => setDraftField('starts_at', event.target.value)}
                  required
                  type="datetime-local"
                  value={draft.starts_at}
                />
              </label>
              <label>
                Ends at (optional)
                <input
                  onChange={(event) => setDraftField('ends_at', event.target.value)}
                  type="datetime-local"
                  value={draft.ends_at}
                />
              </label>
              <label className="field-full">
                Location (optional)
                <input
                  maxLength={200}
                  onChange={(event) => setDraftField('location', event.target.value)}
                  value={draft.location}
                />
              </label>
              <label className="field-full">
                Details
                <textarea
                  maxLength={10000}
                  onChange={(event) => setDraftField('details', event.target.value)}
                  required
                  rows={5}
                  value={draft.details}
                />
              </label>
            </div>
          )}
          <div className="form-actions">
            <button className="button button-primary" disabled={saving} type="submit">
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Publish'}
            </button>
            <button className="button button-secondary" onClick={onCancel} type="button">
              Cancel
            </button>
          </div>
        </form>
      )}

      {isEmpty ? (
        <div className="panel empty-panel">
          <span className="empty-icon" aria-hidden="true">＋</span>
          <h3>No {activeTab === 'syllabus' ? 'syllabus entries' : activeTab} yet</h3>
          <p>
            {canManage
              ? 'Add the first item so students can find it here.'
              : 'A coordinator has not published anything here yet.'}
          </p>
        </div>
      ) : (
        <div className="record-list">
          {activeTab === 'syllabus' &&
            syllabus.map((item) => (
              <article className="panel record-card" key={item.id}>
                <div className="record-meta">
                  <span className="record-tag">SEMESTER {item.semester}</span>
                  <span className="record-code">{item.subject_code}</span>
                  {canManage && (
                    <RecordActions
                      onDelete={() => onDelete('syllabus', item.id)}
                      onEdit={() => startSyllabusEdit(item)}
                    />
                  )}
                </div>
                <h3>{item.title}</h3>
                <p className="record-subtitle">{item.subject_name}</p>
                <p className="record-body preserve-lines">{item.content}</p>
              </article>
            ))}
          {activeTab === 'announcements' &&
            announcements.map((item) => (
              <article className="panel record-card" key={item.id}>
                <div className="record-meta">
                  <span className="record-tag">ANNOUNCEMENT</span>
                  <span className="record-date">{formatDate(item.published_at)}</span>
                  {canManage && (
                    <RecordActions
                      onDelete={() => onDelete('announcements', item.id)}
                      onEdit={() => startAnnouncementEdit(item)}
                    />
                  )}
                </div>
                <h3>{item.title}</h3>
                <p className="record-body preserve-lines">{item.body}</p>
              </article>
            ))}
          {activeTab === 'events' &&
            events.map((item) => (
              <article className="panel record-card" key={item.id}>
                <div className="record-meta">
                  <span className="record-tag">CAMPUS EVENT</span>
                  <span className="record-date">{formatDate(item.starts_at)}</span>
                  {canManage && (
                    <RecordActions
                      onDelete={() => onDelete('events', item.id)}
                      onEdit={() => startEventEdit(item)}
                    />
                  )}
                </div>
                <h3>{item.title}</h3>
                {item.location && <p className="record-subtitle">{item.location}</p>}
                <p className="record-body preserve-lines">{item.details}</p>
                {item.ends_at && (
                  <p className="record-date">Until {formatDate(item.ends_at)}</p>
                )}
              </article>
            ))}
        </div>
      )}
    </section>
  )
}

type RecordActionsProps = {
  onDelete: () => void
  onEdit: () => void
}

function RecordActions({ onDelete, onEdit }: RecordActionsProps) {
  return (
    <div className="record-actions">
      <button className="text-button" onClick={onEdit} type="button">Edit</button>
      <button className="text-button text-button-danger" onClick={onDelete} type="button">
        Delete
      </button>
    </div>
  )
}

export default Dashboard
