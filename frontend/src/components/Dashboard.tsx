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
import Resources from './resources/Resources'

type DashboardProps = {
  client: AppSupabaseClient
  user: User
}

type TabKey = 'overview' | 'syllabus' | 'announcements' | 'events' | 'resources' | 'profile'
type ContentTab = Extract<TabKey, 'syllabus' | 'announcements' | 'events'>
type Notice = { kind: 'success' | 'error'; text: string }

type ContentDraft = {
  semester: string
  subject_code: string
  subject_name: string
  title: string
  content: string
  body: string
  pdfFile: File | null
  pdfPath: string | null
  removePdf: boolean
  posterFile: File | null
  posterPath: string | null
  removePoster: boolean
  details: string
  starts_at: string
  ends_at: string
  location: string
}

type ContentTextField =
  | 'semester'
  | 'subject_code'
  | 'subject_name'
  | 'title'
  | 'content'
  | 'body'
  | 'details'
  | 'starts_at'
  | 'ends_at'
  | 'location'

type AttachmentKind = 'pdf' | 'poster'

const attachmentsBucket = 'student-partner-attachments'
const maxPdfSize = 10 * 1024 * 1024
const maxPosterSize = 5 * 1024 * 1024

const emptyDraft: ContentDraft = {
  semester: '',
  subject_code: '',
  subject_name: '',
  title: '',
  content: '',
  body: '',
  pdfFile: null,
  pdfPath: null,
  removePdf: false,
  posterFile: null,
  posterPath: null,
  removePoster: false,
  details: '',
  starts_at: '',
  ends_at: '',
  location: '',
}

function validateAttachment(file: File, kind: AttachmentKind) {
  if (kind === 'pdf') {
    if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf')) {
      return 'Choose a PDF file.'
    }
    if (file.size > maxPdfSize) return 'PDF files must be 10 MB or smaller.'
    return null
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
  if (!allowedTypes.includes(file.type)) {
    return 'Choose a JPG, PNG, or WebP image.'
  }
  if (file.size > maxPosterSize) return 'Poster images must be 5 MB or smaller.'
  return null
}

function attachmentPath(folder: 'syllabus' | 'announcements', userId: string, file: File) {
  const safeName =
    file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'attachment'
  return `${folder}/${userId}/${crypto.randomUUID()}-${safeName}`
}

async function uploadAttachment(
  client: AppSupabaseClient,
  folder: 'syllabus' | 'announcements',
  userId: string,
  file: File,
) {
  const path = attachmentPath(folder, userId, file)
  const { error } = await client.storage.from(attachmentsBucket).upload(path, file, {
    cacheControl: '3600',
    contentType: file.type,
    upsert: false,
  })
  if (error) throw new Error(error.message)
  return path
}

async function removeAttachments(client: AppSupabaseClient, paths: string[]) {
  const distinctPaths = [...new Set(paths.filter(Boolean))]
  if (distinctPaths.length === 0) return null

  try {
    const { error } = await client.storage.from(attachmentsBucket).remove(distinctPaths)
    return error?.message ?? null
  } catch (requestError) {
    return requestError instanceof Error
      ? requestError.message
      : 'Could not remove the previous attachment from storage.'
  }
}

const navigation: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'syllabus', label: 'Syllabus' },
  { key: 'announcements', label: 'Announcements' },
  { key: 'events', label: 'Events' },
  { key: 'resources', label: 'Resources' },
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

function getEventDateParts(value: string) {
  const date = new Date(value)
  return {
    day: date.toLocaleDateString(undefined, { day: '2-digit' }),
    month: date.toLocaleDateString(undefined, { month: 'short' }),
    time: date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  }
}

function getCalendarDateKey(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function NavIcon({ tab }: { tab: TabKey }) {
  const common = {
    'aria-hidden': true as const,
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeWidth: 1.7,
    viewBox: '0 0 24 24',
  }

  if (tab === 'overview') {
    return (
      <svg {...common}>
        <rect height="7" rx="1.5" width="7" x="3" y="3" />
        <rect height="7" rx="1.5" width="7" x="14" y="3" />
        <rect height="7" rx="1.5" width="7" x="3" y="14" />
        <rect height="7" rx="1.5" width="7" x="14" y="14" />
      </svg>
    )
  }
  if (tab === 'syllabus') {
    return (
      <svg {...common}>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" />
        <path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h8M8 10h8" />
      </svg>
    )
  }
  if (tab === 'announcements') {
    return (
      <svg {...common}>
        <path d="M4 14V9a2 2 0 0 1 2-2h3l8-4v17l-8-4H6a2 2 0 0 1-2-2Z" />
        <path d="m8 16 1.5 5h3L11 17" />
        <path d="M20 9a4 4 0 0 1 0 5" />
      </svg>
    )
  }
  if (tab === 'events') {
    return (
      <svg {...common}>
        <rect height="17" rx="2.5" width="18" x="3" y="4.5" />
        <path d="M7.5 2.5v4M16.5 2.5v4M3 9.5h18M7 13h3M7 16h6" />
      </svg>
    )
  }
  if (tab === 'resources') {
    return (
      <svg {...common}>
        <path d="M5 3.5h9l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20z" />
        <path d="M14 3.5V9h5M8 13h8M8 16h8" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
    </svg>
  )
}

type PrivateAttachmentProps = {
  client: AppSupabaseClient
  path: string
  kind: AttachmentKind
}

function PrivateAttachment({ client, path, kind }: PrivateAttachmentProps) {
  const [signedAttachment, setSignedAttachment] = useState({
    path: '',
    url: '',
    error: '',
  })

  useEffect(() => {
    let active = true

    async function loadSignedUrl() {
      try {
        const { data, error: signedUrlError } = await client.storage
          .from(attachmentsBucket)
          .createSignedUrl(path, 60 * 60)

        if (!active) return
        if (signedUrlError) {
          setSignedAttachment({ path, url: '', error: signedUrlError.message })
        } else if (data?.signedUrl) {
          setSignedAttachment({ path, url: data.signedUrl, error: '' })
        } else {
          setSignedAttachment({
            path,
            url: '',
            error: 'Storage did not return a signed attachment link.',
          })
        }
      } catch (requestError) {
        if (!active) return
        setSignedAttachment({
          path,
          url: '',
          error:
            requestError instanceof Error
              ? requestError.message
              : 'Could not load this attachment.',
        })
      }
    }

    void loadSignedUrl()
    return () => {
      active = false
    }
  }, [client, path])

  const url = signedAttachment.path === path ? signedAttachment.url : ''
  const error = signedAttachment.path === path ? signedAttachment.error : ''

  if (kind === 'poster') {
    return (
      <div className="attachment-poster-wrap">
        {url ? (
          <a href={url} rel="noreferrer" target="_blank">
            <img className="attachment-poster" src={url} alt="Announcement poster" />
          </a>
        ) : (
          <p className={error ? 'attachment-error' : 'attachment-loading'}>
            {error ? `Poster unavailable: ${error}` : 'Loading poster…'}
          </p>
        )}
      </div>
    )
  }

  return url ? (
    <a className="attachment-file-link" href={url} rel="noreferrer" target="_blank">
      View attached PDF <span aria-hidden="true">↗</span>
    </a>
  ) : (
    <p className={error ? 'attachment-error' : 'attachment-loading'}>
      {error ? `PDF unavailable: ${error}` : 'Loading attached PDF…'}
    </p>
  )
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
      pdfPath: entry.pdf_path,
    })
  }

  function startAnnouncementEdit(item: Announcement) {
    setActiveTab('announcements')
    setEditingId(item.id)
    setFormOpen(true)
    setDraft({
      ...emptyDraft,
      title: item.title,
      body: item.body,
      posterPath: item.poster_path,
    })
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
    const uploadedPaths: string[] = []
    const previousPaths: string[] = []

    try {
      if (activeTab === 'syllabus') {
        let pdfPath = draft.removePdf ? null : draft.pdfPath
        if (draft.pdfFile) {
          pdfPath = await uploadAttachment(client, 'syllabus', user.id, draft.pdfFile)
          uploadedPaths.push(pdfPath)
        }
        if (editingId && draft.pdfPath && draft.pdfPath !== pdfPath) {
          previousPaths.push(draft.pdfPath)
        }
        const payload = {
          semester: Number(draft.semester),
          subject_code: draft.subject_code.trim(),
          subject_name: draft.subject_name.trim(),
          title: draft.title.trim(),
          content: draft.content.trim(),
          pdf_path: pdfPath,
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
        let posterPath = draft.removePoster ? null : draft.posterPath
        if (draft.posterFile) {
          posterPath = await uploadAttachment(client, 'announcements', user.id, draft.posterFile)
          uploadedPaths.push(posterPath)
        }
        if (editingId && draft.posterPath && draft.posterPath !== posterPath) {
          previousPaths.push(draft.posterPath)
        }
        const payload = {
          title: draft.title.trim(),
          body: draft.body.trim(),
          poster_path: posterPath,
        }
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
        const cleanupError = await removeAttachments(client, uploadedPaths)
        uploadedPaths.length = 0
        setNotice({
          kind: 'error',
          text: cleanupError
            ? `${requestError.message} The uploaded file could not be cleaned up: ${cleanupError}`
            : requestError.message,
        })
      } else {
        uploadedPaths.length = 0
        const cleanupError = await removeAttachments(client, previousPaths)
        setNotice(
          cleanupError
            ? {
                kind: 'error',
                text: `Saved successfully, but the previous attachment could not be removed: ${cleanupError}`,
              }
            : {
                kind: 'success',
                text: `${activeTab === 'syllabus' ? 'Syllabus entry' : activeTab.slice(0, -1)} ${editingId ? 'updated' : 'published'}.`,
              },
        )
        closeEditor()
        await loadData()
      }
    } catch (requestError) {
      const cleanupError = await removeAttachments(client, uploadedPaths)
      setNotice({
        kind: 'error',
        text: [
          requestError instanceof Error ? requestError.message : 'Could not save this item.',
          cleanupError ? `The uploaded file could not be cleaned up: ${cleanupError}` : '',
        ]
          .filter(Boolean)
          .join(' '),
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(table: ContentTab, id: string) {
    if (!window.confirm('Delete this item? This cannot be undone.')) return
    setNotice(null)
    const attachment =
      table === 'syllabus'
        ? syllabus.find((item) => item.id === id)?.pdf_path
        : table === 'announcements'
          ? announcements.find((item) => item.id === id)?.poster_path
          : null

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
        const cleanupError = attachment
          ? await removeAttachments(client, [attachment])
          : null
        setNotice(
          cleanupError
            ? {
                kind: 'error',
                text: `Item deleted, but its attachment could not be removed: ${cleanupError}`,
              }
            : { kind: 'success', text: 'Item deleted.' },
        )
        await loadData()
      }
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not delete this item.',
      })
    }
  }

  function setDraftField(field: ContentTextField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  function setDraftFile(field: 'pdfFile' | 'posterFile', file: File | null) {
    if (file) {
      const kind = field === 'pdfFile' ? 'pdf' : 'poster'
      const validationError = validateAttachment(file, kind)
      if (validationError) {
        setDraft((current) => ({ ...current, [field]: null }))
        setNotice({ kind: 'error', text: validationError })
        return
      }
    }

    setNotice(null)
    setDraft((current) => ({
      ...current,
      [field]: file,
      [field === 'pdfFile' ? 'removePdf' : 'removePoster']: false,
    }))
  }

  function setDraftFlag(field: 'removePdf' | 'removePoster', value: boolean) {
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
              <NavIcon tab={item.key} />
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
              client={client}
              events={upcomingEvents}
              profile={profile}
              syllabus={syllabus}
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
          ) : !loadError && activeTab === 'resources' ? (
            <Resources client={client} role={role} user={user} />
          ) : !loadError && isContentTab(activeTab) ? (
            <ContentPage
              activeTab={activeTab}
              announcements={announcements}
              canManage={role === 'coordinator'}
              client={client}
              draft={draft}
              editingId={editingId}
              events={events}
              formOpen={formOpen}
              saving={saving}
              setDraftField={setDraftField}
              setDraftFile={setDraftFile}
              setDraftFlag={setDraftFlag}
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
  client: AppSupabaseClient
  events: CampusEvent[]
  profile: Profile | null
  syllabus: SyllabusEntry[]
  onNavigate: (tab: TabKey) => void
}

function Overview({
  announcements,
  client,
  events,
  profile,
  syllabus,
  onNavigate,
}: OverviewProps) {
  const [selectedSemester, setSelectedSemester] = useState<number | null>(null)
  const semesters = [...new Set(syllabus.map((entry) => entry.semester))].sort(
    (first, second) => first - second,
  )
  const visibleSyllabus = syllabus
    .filter((entry) => selectedSemester === null || entry.semester === selectedSemester)
    .slice(0, 3)

  return (
    <section className="overview">
      <div className="welcome-panel">
        <div className="welcome-copy">
          <p className="eyebrow">Your campus learning hub</p>
          <h2>Discover what you can learn, {profile?.full_name ?? 'student'}.</h2>
          <p>
            Find your syllabus, stay in the loop, and explore what is happening
            around campus.
          </p>
          <div className="welcome-details">
            <span className="welcome-detail">
              <NavIcon tab="syllabus" />
              {profile?.department || 'College community'}
            </span>
            {profile?.semester && (
              <span className="welcome-detail">
                Semester {profile.semester}
              </span>
            )}
          </div>
          <button
            className="button button-primary welcome-action"
            onClick={() => onNavigate('syllabus')}
            type="button"
          >
            Explore syllabus <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <span className="learn-sun" />
          <span className="learn-book">
            <span />
            <span />
          </span>
          <span className="learn-leaf learn-leaf-one" />
          <span className="learn-leaf learn-leaf-two" />
        </div>
      </div>

      <section className="featured-section">
        <div className="section-title-row">
          <div>
            <p className="eyebrow">Your academic library</p>
            <h2>Explore the syllabus</h2>
          </div>
          <button className="text-button panel-link" onClick={() => onNavigate('syllabus')} type="button">
            Browse all <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="semester-filters" aria-label="Filter syllabus by semester">
          <button
            aria-pressed={selectedSemester === null}
            className={`semester-filter${selectedSemester === null ? ' semester-filter-active' : ''}`}
            onClick={() => setSelectedSemester(null)}
            type="button"
          >
            All semesters
          </button>
          {semesters.map((semester) => (
            <button
              aria-pressed={selectedSemester === semester}
              className={`semester-filter${selectedSemester === semester ? ' semester-filter-active' : ''}`}
              key={semester}
              onClick={() => setSelectedSemester(semester)}
              type="button"
            >
              Semester {semester}
            </button>
          ))}
        </div>
        {visibleSyllabus.length === 0 ? (
          <div className="syllabus-empty">
            <span className="syllabus-empty-icon"><NavIcon tab="syllabus" /></span>
            <div>
              <strong>{syllabus.length === 0 ? 'Your syllabus library is ready' : 'No entries for this semester yet'}</strong>
              <p>
                {syllabus.length === 0
                  ? 'Academic materials will appear here when a coordinator adds them.'
                  : 'Choose another semester to see available syllabus entries.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="featured-grid">
            {visibleSyllabus.map((entry, index) => (
              <article className={`featured-card featured-card-${index + 1}`} key={entry.id}>
                <div className="featured-card-art" aria-hidden="true">
                  <span className="featured-art-orbit" />
                  <span className="featured-art-symbol">
                    <NavIcon tab="syllabus" />
                  </span>
                  <span className="featured-art-code">{entry.subject_code}</span>
                </div>
                <div className="featured-card-content">
                  <span className="featured-card-kicker">SEM {entry.semester} <span>·</span> {entry.subject_code}</span>
                  <h3>{entry.subject_name}</h3>
                  <p>{entry.title}</p>
                  <button
                    className="featured-card-link"
                    onClick={() => onNavigate('syllabus')}
                    type="button"
                  >
                    Open syllabus <span aria-hidden="true">→</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="overview-columns">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Campus noticeboard</p>
              <h2>Latest updates</h2>
            </div>
            <button className="text-button panel-link" onClick={() => onNavigate('announcements')} type="button">
              View all <span aria-hidden="true">→</span>
            </button>
          </div>
          {announcements.length === 0 ? (
            <p className="empty-state">No announcements have been published yet.</p>
          ) : (
            <ul className="announcement-list">
              {announcements.slice(0, 3).map((item) => (
                <li className="announcement-item" key={item.id}>
                  <span className="announcement-marker" aria-hidden="true" />
                  <div className="announcement-copy">
                    <span className="announcement-date">{formatDate(item.published_at)}</span>
                    <strong>{item.title}</strong>
                    <p>{item.body}</p>
                    {item.poster_path && (
                      <PrivateAttachment client={client} kind="poster" path={item.poster_path} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Save the date</p>
              <h2>Coming up</h2>
            </div>
            <button className="text-button panel-link" onClick={() => onNavigate('events')} type="button">
              Calendar <span aria-hidden="true">→</span>
            </button>
          </div>
          {events.length === 0 ? (
            <p className="empty-state">No upcoming events have been added.</p>
          ) : (
            <ul className="event-agenda">
              {events.slice(0, 3).map((item) => (
                <li className="event-agenda-item" key={item.id}>
                  <span className="event-date-tile">
                    <strong>{getEventDateParts(item.starts_at).day}</strong>
                    <small>{getEventDateParts(item.starts_at).month}</small>
                  </span>
                  <div className="event-agenda-copy">
                    <strong>{item.title}</strong>
                    <span>
                      {getEventDateParts(item.starts_at).time}
                      {item.location ? ` · ${item.location}` : ''}
                    </span>
                  </div>
                  <span className="event-agenda-arrow" aria-hidden="true">↗</span>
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
  client: AppSupabaseClient
  draft: ContentDraft
  editingId: string | null
  events: CampusEvent[]
  formOpen: boolean
  saving: boolean
  setDraftField: (field: ContentTextField, value: string) => void
  setDraftFile: (field: 'pdfFile' | 'posterFile', file: File | null) => void
  setDraftFlag: (field: 'removePdf' | 'removePoster', value: boolean) => void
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
  client,
  draft,
  editingId,
  events,
  formOpen,
  saving,
  setDraftField,
  setDraftFile,
  setDraftFlag,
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
                <label className="field-full">
                  Attach syllabus PDF (optional)
                  <input
                    accept="application/pdf,.pdf"
                    onChange={(event) =>
                      setDraftFile('pdfFile', event.currentTarget.files?.[0] ?? null)
                    }
                    type="file"
                  />
                  <span className="field-hint">PDF only, up to 10 MB.</span>
                </label>
                {draft.pdfPath && (
                  <div className="field-full attachment-editor-current">
                    <PrivateAttachment client={client} kind="pdf" path={draft.pdfPath} />
                    <label className="attachment-remove">
                      <input
                        checked={draft.removePdf}
                        onChange={(event) => setDraftFlag('removePdf', event.target.checked)}
                        type="checkbox"
                      />
                      Remove attached PDF
                    </label>
                  </div>
                )}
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
              <label className="field-full">
                Poster image (optional)
                <input
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) =>
                    setDraftFile('posterFile', event.currentTarget.files?.[0] ?? null)
                  }
                  type="file"
                />
                <span className="field-hint">JPG, PNG, or WebP, up to 5 MB.</span>
              </label>
              {draft.posterPath && (
                <div className="field-full attachment-editor-current">
                  <PrivateAttachment client={client} kind="poster" path={draft.posterPath} />
                  <label className="attachment-remove">
                    <input
                      checked={draft.removePoster}
                      onChange={(event) => setDraftFlag('removePoster', event.target.checked)}
                      type="checkbox"
                    />
                    Remove poster image
                  </label>
                </div>
              )}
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

      {activeTab === 'events' ? (
        <EventsCalendar
          canManage={canManage}
          events={events}
          onDelete={onDelete}
          onEdit={startEventEdit}
        />
      ) : isEmpty ? (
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
                {item.pdf_path && <PrivateAttachment client={client} kind="pdf" path={item.pdf_path} />}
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
                {item.poster_path && (
                  <PrivateAttachment client={client} kind="poster" path={item.poster_path} />
                )}
              </article>
            ))}
        </div>
      )}
    </section>
  )
}

type EventsCalendarProps = {
  canManage: boolean
  events: CampusEvent[]
  onDelete: (table: ContentTab, id: string) => void
  onEdit: (item: CampusEvent) => void
}

function EventsCalendar({ canManage, events, onDelete, onEdit }: EventsCalendarProps) {
  const [initialDate] = useState(() => {
    const now = new Date()
    const initialEvent =
      events.find((event) => new Date(event.starts_at) >= now) ??
      events[events.length - 1]
    return initialEvent ? new Date(initialEvent.starts_at) : now
  })
  const [todayKey] = useState(() => getCalendarDateKey(new Date()))
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(initialDate.getFullYear(), initialDate.getMonth(), 1),
  )
  const [selectedDate, setSelectedDate] = useState(
    () =>
      new Date(
        initialDate.getFullYear(),
        initialDate.getMonth(),
        initialDate.getDate(),
      ),
  )

  const year = visibleMonth.getFullYear()
  const month = visibleMonth.getMonth()
  const firstWeekday = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7
  const gridStart = new Date(year, month, 1 - firstWeekday)
  const calendarDays = Array.from(
    { length: cellCount },
    (_, index) =>
      new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + index,
      ),
  )
  const eventsByDate = new Map<string, CampusEvent[]>()
  for (const event of events) {
    const key = getCalendarDateKey(new Date(event.starts_at))
    eventsByDate.set(key, [...(eventsByDate.get(key) ?? []), event])
  }
  const selectedEvents = eventsByDate.get(getCalendarDateKey(selectedDate)) ?? []
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

  function showMonth(offset: number) {
    const nextMonth = new Date(year, month + offset, 1)
    const firstEvent = events.find((event) => {
      const eventDate = new Date(event.starts_at)
      return eventDate.getFullYear() === nextMonth.getFullYear() &&
        eventDate.getMonth() === nextMonth.getMonth()
    })
    setVisibleMonth(nextMonth)
    setSelectedDate(firstEvent ? new Date(firstEvent.starts_at) : nextMonth)
  }

  function showToday() {
    const today = new Date()
    setVisibleMonth(new Date(today.getFullYear(), today.getMonth(), 1))
    setSelectedDate(new Date(today.getFullYear(), today.getMonth(), today.getDate()))
  }

  function selectDate(date: Date) {
    setSelectedDate(date)
    if (date.getMonth() !== month || date.getFullYear() !== year) {
      setVisibleMonth(new Date(date.getFullYear(), date.getMonth(), 1))
    }
  }

  return (
    <section className="events-calendar-layout">
      <div className="panel calendar-panel">
        <div className="calendar-heading">
          <div>
            <p className="eyebrow">Campus schedule</p>
            <h3>{visibleMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
          </div>
          <div className="calendar-controls">
            <button className="calendar-today-button" onClick={showToday} type="button">
              Today
            </button>
            <button
              aria-label="Previous month"
              className="calendar-nav-button"
              onClick={() => showMonth(-1)}
              type="button"
            >
              ‹
            </button>
            <button
              aria-label="Next month"
              className="calendar-nav-button"
              onClick={() => showMonth(1)}
              type="button"
            >
              ›
            </button>
          </div>
        </div>

        <div aria-label="Days of the week" className="calendar-grid calendar-weekdays">
          {weekdays.map((weekday) => (
            <span key={weekday}>{weekday}</span>
          ))}
        </div>
        <div aria-label="Calendar dates" className="calendar-grid calendar-days">
          {calendarDays.map((date) => {
            const dateKey = getCalendarDateKey(date)
            const dayEvents = eventsByDate.get(dateKey) ?? []
            const isCurrentMonth = date.getMonth() === month
            const isSelected = dateKey === getCalendarDateKey(selectedDate)
            const isToday = dateKey === todayKey
            const eventLabel =
              dayEvents.length > 0
                ? `, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}: ${dayEvents.map((event) => event.title).join(', ')}`
                : ''

            return (
              <button
                aria-label={`${date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${eventLabel}`}
                aria-pressed={isSelected}
                className={[
                  'calendar-day',
                  isCurrentMonth ? '' : 'calendar-day-outside',
                  isSelected ? 'calendar-day-selected' : '',
                  isToday ? 'calendar-day-today' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                key={dateKey}
                onClick={() => selectDate(date)}
                type="button"
              >
                <span>{date.getDate()}</span>
                {dayEvents.length > 0 && (
                  <span aria-hidden="true" className="calendar-event-indicator">
                    {dayEvents.length > 1 ? dayEvents.length : ''}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <p className="calendar-legend">
          <span aria-hidden="true" className="calendar-event-indicator" />
          Dates with events
        </p>
      </div>

      <div className="calendar-agenda">
        <div className="calendar-agenda-heading">
          <div>
            <p className="eyebrow">Your agenda</p>
            <h3>
              {selectedDate.toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </h3>
          </div>
          <span className="agenda-count">
            {selectedEvents.length} {selectedEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {selectedEvents.length === 0 ? (
          <div className="panel calendar-empty">
            <p>No events scheduled for this day.</p>
            {events.length === 0 && (
              <span>
                {canManage
                  ? 'Add an event to get the campus calendar started.'
                  : 'A coordinator has not published any events yet.'}
              </span>
            )}
          </div>
        ) : (
          <div className="record-list">
            {selectedEvents.map((item) => (
              <article className="panel record-card" key={item.id}>
                <div className="record-meta">
                  <span className="record-tag">CAMPUS EVENT</span>
                  <span className="record-date">{getEventDateParts(item.starts_at).time}</span>
                  {canManage && (
                    <RecordActions
                      onDelete={() => onDelete('events', item.id)}
                      onEdit={() => onEdit(item)}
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
      </div>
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
