import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import parseSpreadsheet from 'tabularjs'
import type {
  Announcement,
  AdminAccount,
  AppRole,
  BehaviorReport,
  CampusEvent,
  Profile,
  SyllabusEntry,
  TeacherDirectoryEntry,
} from '../lib/database.types'
import { getFunctionErrorMessage, type AppSupabaseClient } from '../lib/supabase'

type DashboardProps = {
  client: AppSupabaseClient
  user: User
}

type TabKey =
  | 'overview'
  | 'syllabus'
  | 'announcements'
  | 'events'
  | 'teachers'
  | 'cohort'
  | 'reports'
  | 'admin'
  | 'profile'
type ContentTab = Extract<TabKey, 'syllabus' | 'announcements' | 'events'>
type Notice = { kind: 'success' | 'error'; text: string }
const currentYear = new Date().getFullYear()
type ProfileForm = {
  full_name: string
  department: string
  semester: string
  admission_year: string
  skills: string
  interests: string
  github_url: string
  linkedin_url: string
  title: string
  bio: string
}

function roleLabel(role: AppRole) {
  switch (role) {
    case 'coordinator':
    case 'student_coordinator':
      return 'Student coordinator'
    case 'main_coordinator':
      return 'Main coordinator'
    case 'teacher':
      return 'Teacher'
    default:
      return 'Student'
  }
}

function canManageAcademicContent(role: AppRole) {
  return role !== 'student'
}

function canManageCohorts(role: AppRole) {
  return role === 'student_coordinator' || role === 'main_coordinator'
}

function canManageCoordinatorTools(role: AppRole) {
  return role === 'main_coordinator'
}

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

type AttachmentKind = 'pdf' | 'poster' | 'evidence'

const attachmentsBucket = 'student-partner-attachments'
const maxPdfSize = 10 * 1024 * 1024
const maxPosterSize = 5 * 1024 * 1024
const maxStudentImportFileSize = 5 * 1024 * 1024
const maxStudentImportRows = 250

type StudentImportRow = {
  rowNumber: number
  admissionNumber: string
  email: string
}

type StudentImportResult = {
  rowNumber: number
  admissionNumber: string
  email: string
  status: 'imported' | 'skipped'
  message: string
}

async function parseStudentSpreadsheet(file: File): Promise<StudentImportRow[]> {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (!extension || !['csv', 'xlsx'].includes(extension)) {
    throw new Error('Choose a .csv or .xlsx spreadsheet.')
  }
  if (file.size > maxStudentImportFileSize) {
    throw new Error('Spreadsheet files must be 5 MB or smaller.')
  }

  const workbook = await parseSpreadsheet(file, { extension })
  const rows = workbook.worksheets[0]?.data
  if (!rows || rows.length < 2) {
    throw new Error('The first worksheet must contain a header row and at least one student.')
  }
  if (rows.length - 1 > maxStudentImportRows) {
    throw new Error(`Import up to ${maxStudentImportRows} student rows at a time.`)
  }

  const headers = rows[0].map((cell) =>
    String(cell ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ''),
  )
  const admissionIndex = headers.findIndex((header) =>
    ['admissionnumber', 'admissionno', 'username'].includes(header),
  )
  const emailIndex = headers.findIndex((header) =>
    ['email', 'emailid', 'emailaddress'].includes(header),
  )
  if (admissionIndex < 0 || emailIndex < 0) {
    throw new Error('The header row needs an admission number (or username) and an email column.')
  }

  return rows.slice(1).flatMap((row, index) => {
    const admission = row[admissionIndex]
    const email = row[emailIndex]
    const admissionNumber = String(admission ?? '').trim()
    const emailAddress = String(email ?? '').trim()
    if (!admissionNumber && !emailAddress) return []
    return [{
      rowNumber: index + 2,
      admissionNumber,
      email: emailAddress,
    }]
  })
}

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

function attachmentPath(folder: 'syllabus' | 'announcements' | 'reports', userId: string, file: File) {
  const safeName =
    file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'attachment'
  return `${folder}/${userId}/${crypto.randomUUID()}-${safeName}`
}

async function uploadAttachment(
  client: AppSupabaseClient,
  folder: 'syllabus' | 'announcements' | 'reports',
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
  { key: 'teachers', label: 'Teachers' },
  { key: 'cohort', label: 'Cohort updates' },
  { key: 'reports', label: 'Behaviour reports' },
  { key: 'admin', label: 'Coordinator tools' },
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
  if (tab === 'teachers') {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="3" />
        <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 15a5 5 0 0 1 3.5 4.8" />
      </svg>
    )
  }
  if (tab === 'cohort') {
    return (
      <svg {...common}>
        <rect height="17" rx="2.5" width="18" x="3" y="4.5" />
        <path d="M7.5 2.5v4M16.5 2.5v4M3 9.5h18M8 13h8M8 16h5" />
      </svg>
    )
  }
  if (tab === 'reports') {
    return (
      <svg {...common}>
        <path d="M12 3 3.5 7v5.5c0 4.1 3.5 7.3 8.5 8.5 5-1.2 8.5-4.4 8.5-8.5V7z" />
        <path d="M12 8v4M12 16h.01" />
      </svg>
    )
  }
  if (tab === 'admin') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.9Z" />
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
      {kind === 'evidence' ? 'View report evidence' : 'View attached PDF'}{' '}
      <span aria-hidden="true">↗</span>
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
  const [teacherProfiles, setTeacherProfiles] = useState<TeacherDirectoryEntry[]>([])
  const [upcomingEvents, setUpcomingEvents] = useState<CampusEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [showProfilePrompt, setShowProfilePrompt] = useState(false)
  const [isSuspended, setIsSuspended] = useState(false)
  const [profileForm, setProfileForm] = useState<ProfileForm>({
    full_name: '',
    department: '',
    semester: '',
    admission_year: '',
    skills: '',
    interests: '',
    github_url: '',
    linkedin_url: '',
    title: '',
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
        teacherProfilesResult,
      ] = await Promise.all([
        client.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle(),
        client.from('syllabus_entries').select('*').order('semester').order('subject_code'),
        client.from('announcements').select('*').order('published_at', { ascending: false }),
        client.from('events').select('*').order('starts_at'),
        client.rpc('list_teacher_directory'),
      ])

      if (profileResult.data?.is_suspended) {
        setProfile(profileResult.data)
        setIsSuspended(true)
        setRole(roleResult.data?.role ?? 'student')
        return
      }

      const errors = [
        profileResult.error,
        roleResult.error,
        syllabusResult.error,
        announcementsResult.error,
        eventsResult.error,
        teacherProfilesResult.error,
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
      setIsSuspended(profileResult.data.is_suspended)
      setProfileForm({
        full_name: profileResult.data.full_name,
        department: profileResult.data.department ?? '',
        semester: profileResult.data.semester?.toString() ?? '',
        admission_year: profileResult.data.admission_year?.toString() ?? '',
        skills: profileResult.data.skills.join(', '),
        interests: profileResult.data.interests.join(', '),
        github_url: profileResult.data.github_url ?? '',
        linkedin_url: profileResult.data.linkedin_url ?? '',
        title: profileResult.data.title ?? '',
        bio: profileResult.data.bio,
      })
      setShowProfilePrompt(
        !profileResult.data.profile_completed &&
          profileResult.data.onboarding_dismissed_at === null,
      )
      if (profileResult.data.is_suspended) return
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
      setTeacherProfiles(teacherProfilesResult.data ?? [])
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

    if (!profileForm.full_name.trim() || !profileForm.department.trim()) {
      setNotice({ kind: 'error', text: 'Full name and department are required.' })
      setSaving(false)
      return
    }

    const admissionYearValue = profileForm.admission_year.trim()
    const admissionYear = admissionYearValue ? Number(admissionYearValue) : null
    if (
      admissionYear !== null &&
      (!Number.isInteger(admissionYear) || admissionYear < 1950 || admissionYear > currentYear)
    ) {
      setNotice({ kind: 'error', text: 'Admission year must be a valid past or current year.' })
      setSaving(false)
      return
    }

    const profileUrls = [
      { label: 'GitHub', value: profileForm.github_url.trim(), host: 'github.com' },
      { label: 'LinkedIn', value: profileForm.linkedin_url.trim(), host: 'linkedin.com' },
    ]
    for (const profileUrl of profileUrls) {
      if (!profileUrl.value) continue
      try {
        const url = new URL(profileUrl.value)
        const validHost =
          profileUrl.host === 'github.com'
            ? url.hostname === 'github.com' || url.hostname === 'www.github.com'
            : url.hostname === 'linkedin.com' || url.hostname === 'www.linkedin.com'
        if (url.protocol !== 'https:' || !validHost) {
          throw new Error()
        }
      } catch {
        setNotice({
          kind: 'error',
          text: `Enter a valid HTTPS ${profileUrl.label} profile link.`,
        })
        setSaving(false)
        return
      }
    }

    const skillList = profileForm.skills.split(',').map((item) => item.trim()).filter(Boolean)
    const interestList = profileForm.interests.split(',').map((item) => item.trim()).filter(Boolean)
    if (skillList.length > 30 || interestList.length > 30) {
      setNotice({ kind: 'error', text: 'Enter no more than 30 skills or 30 interests.' })
      setSaving(false)
      return
    }

    try {
      const { data, error } = await client
        .from('profiles')
        .update({
          full_name: profileForm.full_name.trim(),
          department: profileForm.department.trim(),
          admission_year: admissionYear,
          skills: skillList,
          interests: interestList,
          github_url: profileForm.github_url.trim() || null,
          linkedin_url: profileForm.linkedin_url.trim() || null,
          title: profileForm.title.trim() || null,
          bio: profileForm.bio.trim(),
          profile_completed: true,
        })
        .eq('id', user.id)
        .select()
        .single()

      if (error) {
        setNotice({ kind: 'error', text: error.message })
      } else {
        setProfile(data)
        setIsSuspended(data.is_suspended)
        setShowProfilePrompt(false)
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

  async function handleProfileLater() {
    setSaving(true)
    setNotice(null)
    try {
      const dismissedAt = new Date().toISOString()
      const { data, error } = await client
        .from('profiles')
        .update({ onboarding_dismissed_at: dismissedAt })
        .eq('id', user.id)
        .select()
        .single()

      if (error) throw error
      setProfile(data)
      setShowProfilePrompt(false)
      setNotice({ kind: 'success', text: 'No problem. You can complete your profile any time from My profile.' })
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not save your choice.',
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
          {navigation
            .filter((item) =>
              item.key === 'cohort' || item.key === 'reports'
                ? canManageCohorts(role)
                : item.key === 'admin'
                  ? canManageCoordinatorTools(role)
                  : true,
            )
            .map((item) => (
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
              <small>{roleLabel(role)}</small>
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
          <span className={`role-chip${role !== 'student' ? ' role-chip-coordinator' : ''}`}>
            {roleLabel(role)} access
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

          {isSuspended ? (
            <section className="panel suspended-panel">
              <p className="eyebrow">Account access</p>
              <h2>This account is temporarily suspended</h2>
              <p>Contact a main student coordinator if you believe this is a mistake.</p>
              <button className="button button-secondary" onClick={handleSignOut} type="button">
                Sign out
              </button>
            </section>
          ) : loading ? (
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
              admissionNumber={profile?.admission_number ?? ''}
              email={user.email ?? ''}
              form={profileForm}
              role={role}
              saving={saving}
              setForm={setProfileForm}
              onSubmit={handleProfileSave}
            />
          ) : !loadError && activeTab === 'teachers' ? (
            <TeacherDirectory teachers={teacherProfiles} />
          ) : !loadError && activeTab === 'cohort' && canManageCohorts(role) ? (
            <CohortUpdatesPage client={client} />
          ) : !loadError && activeTab === 'reports' && canManageCohorts(role) ? (
            <BehaviorReportsPage client={client} userId={user.id} role={role} />
          ) : !loadError && activeTab === 'admin' && canManageCoordinatorTools(role) ? (
            <CoordinatorToolsPage client={client} currentUserId={user.id} />
          ) : !loadError && isContentTab(activeTab) ? (
            <ContentPage
              activeTab={activeTab}
              announcements={announcements}
              canManage={canManageAcademicContent(role)}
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
          {showProfilePrompt && !loading && !isSuspended && (
            <div className="profile-prompt-backdrop">
              <section
                aria-labelledby="profile-prompt-title"
                aria-modal="true"
                className="profile-prompt panel"
                role="dialog"
              >
                <span aria-hidden="true" className="profile-prompt-icon">✦</span>
                <p className="eyebrow">A quick first step</p>
                <h2 id="profile-prompt-title">Complete your profile</h2>
                <p>
                  Add your full name and department so your campus space is ready.
                  You can fill in the rest of your profile later.
                </p>
                {notice?.kind === 'error' && (
                  <p className="notice notice-error" role="alert">{notice.text}</p>
                )}
                <button
                  className="button button-primary button-wide"
                  onClick={() => {
                    setShowProfilePrompt(false)
                    setActiveTab('profile')
                  }}
                  type="button"
                >
                  Complete profile
                </button>
                <button
                  className="text-button profile-prompt-later"
                  disabled={saving}
                  onClick={() => void handleProfileLater()}
                  type="button"
                >
                  {saving ? 'Saving…' : 'I’ll do this later'}
                </button>
              </section>
            </div>
          )}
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

type AccountAuditEntry = {
  id: string
  target_user_id: string
  target_email: string
  action: string
  performed_by: string | null
  details: unknown
  created_at: string
}

function CoordinatorToolsPage({
  client,
  currentUserId,
}: {
  client: AppSupabaseClient
  currentUserId: string
}) {
  const [accounts, setAccounts] = useState<AdminAccount[]>([])
  const [audit, setAudit] = useState<AccountAuditEntry[]>([])
  const [importRows, setImportRows] = useState<StudentImportRow[]>([])
  const [importResults, setImportResults] = useState<StudentImportResult[]>([])
  const [batchPassword, setBatchPassword] = useState('')
  const [batchPasswordVisible, setBatchPasswordVisible] = useState(false)
  const [batchId, setBatchId] = useState<string | null>(null)
  const [spreadsheetName, setSpreadsheetName] = useState('')
  const [loading, setLoading] = useState(true)
  const [workingId, setWorkingId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadAdminData = useCallback(async () => {
    try {
      const [accountsResult, auditResult] = await Promise.all([
        client.rpc('list_admin_accounts'),
        client.from('account_action_audit').select('*').order('created_at', { ascending: false }).limit(25),
      ])
      if (accountsResult.error || auditResult.error) {
        setError(
          [accountsResult.error?.message, auditResult.error?.message]
            .filter(Boolean)
            .join(' · '),
        )
      } else {
        setAccounts(accountsResult.data ?? [])
        setAudit(auditResult.data ?? [])
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load coordinator tools.')
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    // Load protected coordinator account data when the admin tools open.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadAdminData()
  }, [loadAdminData])

  async function toggleSuspension(account: AdminAccount) {
    const suspend = !account.is_suspended
    const action = suspend ? 'suspend' : 'reactivate'
    if (!window.confirm(`${suspend ? 'Temporarily suspend' : 'Reactivate'} ${account.full_name} (${account.email})?`)) {
      return
    }
    setWorkingId(account.user_id)
    setError('')
    setNotice('')
    try {
      const { error: actionError } = await client.rpc('set_account_suspension', {
        p_target_user_id: account.user_id,
        p_suspend: suspend,
      })
      if (actionError) {
        setError(actionError.message)
      } else {
        setNotice(`Account ${action === 'suspend' ? 'suspended' : 'reactivated'}.`)
        await loadAdminData()
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not change account status.')
    } finally {
      setWorkingId('')
    }
  }

  async function deleteAccount(account: AdminAccount) {
    const confirmed = window.confirm(
      `Permanently delete ${account.full_name} (${account.email})? This cannot be undone. Their reports and published academic records will be retained; authored content will be attributed to your coordinator account.`,
    )
    if (!confirmed) return

    setWorkingId(account.user_id)
    setError('')
    setNotice('')
    try {
      const { data, error: functionError } = await client.functions.invoke('delete-user', {
        body: { userId: account.user_id },
      })
      if (functionError) {
        setError(await getFunctionErrorMessage(functionError, 'Could not delete the account.'))
      } else if (data?.error) {
        setError(data.error)
      } else {
        setNotice(data?.message ?? 'Account permanently deleted.')
        await loadAdminData()
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not delete the account.')
    } finally {
      setWorkingId('')
    }
  }

  async function selectImportFile(file: File | null) {
    setError('')
    setNotice('')
    setImportRows([])
    setImportResults([])
    setBatchPassword('')
    setBatchId(null)
    setSpreadsheetName('')
    if (!file) return

    try {
      const rows = await parseStudentSpreadsheet(file)
      setImportRows(rows)
      setSpreadsheetName(file.name)
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not read the spreadsheet.',
      )
    }
  }

  async function importStudents(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (importRows.length === 0) {
      setError('Choose a spreadsheet with student rows first.')
      return
    }

    setWorkingId('student-import')
    setError('')
    setNotice('')
    setImportResults([])
    setBatchPassword('')
    const temporaryPassword = `${crypto.randomUUID()}-G7!`
    try {
      const { data, error: functionError } = await client.functions.invoke<{
        batchId: string | null
        importedCount: number
        results: StudentImportResult[]
        error?: string
      }>('import-students', {
        body: { action: 'import', rows: importRows, password: temporaryPassword },
      })
      if (functionError) {
        throw new Error(
          await getFunctionErrorMessage(functionError, 'Could not import student accounts.'),
        )
      }
      if (data?.error) throw new Error(data.error)

      const results = data?.results ?? []
      const importedCount = data?.importedCount ?? 0
      setImportResults(results)
      setBatchId(data?.batchId ?? null)
      if (importedCount > 0) {
        setBatchPassword(temporaryPassword)
        setNotice(
          `${importedCount} account${importedCount === 1 ? '' : 's'} imported. Students will receive an email OTP on first sign-in to set a personal password.`,
        )
      } else {
        setNotice('No accounts were imported. Review the skipped rows below.')
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not import student accounts.',
      )
    } finally {
      setWorkingId('')
    }
  }

  async function rollbackLatestImport() {
    if (
      !window.confirm(
        'Undo the latest import? This permanently removes every account in that batch. The undo is refused if any imported student has signed in.',
      )
    ) {
      return
    }

    setWorkingId('student-rollback')
    setError('')
    setNotice('')
    try {
      const { data, error: functionError } = await client.functions.invoke<{
        message?: string
        error?: string
      }>('import-students', {
        body: { action: 'rollback', batchId },
      })
      if (functionError) {
        throw new Error(
          await getFunctionErrorMessage(functionError, 'Could not roll back the latest import.'),
        )
      }
      if (data?.error) throw new Error(data.error)
      setNotice(data?.message ?? 'Latest import batch rolled back.')
      setImportResults([])
      setBatchPassword('')
      setBatchId(null)
      await loadAdminData()
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not roll back the latest import.',
      )
    } finally {
      setWorkingId('')
    }
  }

  async function copyBatchPassword() {
    try {
      await navigator.clipboard.writeText(batchPassword)
      setNotice('Temporary batch password copied. Share it only through a private channel.')
    } catch (copyError) {
      setError(
        copyError instanceof Error
          ? `Could not copy the password: ${copyError.message}`
          : 'Could not copy the password.',
      )
    }
  }

  return (
    <section className="content-page">
      <div>
        <p className="eyebrow">Main coordinator</p>
        <h2 className="page-section-title">Coordinator tools</h2>
        <p className="page-section-copy">
          Suspend accounts temporarily or permanently delete them. Every action is audited.
        </p>
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <div className="panel admin-account-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Student onboarding</p>
            <h3>Import students</h3>
          </div>
        </div>
        <p className="page-section-copy">
          Upload a CSV or XLSX with <code>admission_number</code> and <code>email</code> columns.
          Import up to {maxStudentImportRows} students at a time; invalid and duplicate rows are
          skipped and reported.
        </p>
        <p className="form-hint">
          Imported accounts receive one email OTP when they sign in with the temporary batch
          password and must verify it while setting a personal password before accessing the app.
          Admission numbers should be stored as text in Excel to preserve leading zeroes.
        </p>
        <form className="form-stack student-import-form" onSubmit={(event) => void importStudents(event)}>
          <label>
            Student spreadsheet
            <input
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => void selectImportFile(event.currentTarget.files?.[0] ?? null)}
              required={!spreadsheetName}
              type="file"
            />
            <span className="field-hint">CSV or XLSX, up to 5 MB. Only the first worksheet is read.</span>
          </label>
          {spreadsheetName && (
            <p className="field-hint">
              {spreadsheetName} · {importRows.length} student row{importRows.length === 1 ? '' : 's'} parsed
            </p>
          )}
          <button
            className="button button-primary"
            disabled={workingId !== '' || importRows.length === 0}
            type="submit"
          >
            {workingId === 'student-import' ? 'Importing…' : 'Import valid rows'}
          </button>
        </form>

        {batchPassword && (
          <div className="student-import-password">
            <label>
              Temporary batch password
              <input
                autoComplete="off"
                readOnly
                type={batchPasswordVisible ? 'text' : 'password'}
                value={batchPassword}
              />
            </label>
            <div className="admin-account-actions">
              <button
                className="button button-secondary"
                onClick={() => setBatchPasswordVisible((visible) => !visible)}
                type="button"
              >
                {batchPasswordVisible ? 'Hide' : 'Show'}
              </button>
              <button className="button button-secondary" onClick={() => void copyBatchPassword()} type="button">
                Copy
              </button>
            </div>
            <p className="field-hint">
              Shown only for this session and not stored. Send it privately, never in the spreadsheet
              or a group email.
            </p>
          </div>
        )}

        {importResults.length > 0 && (
          <div className="student-import-results">
            <p className="eyebrow">
              Import results · {importResults.filter((row) => row.status === 'imported').length} imported ·{' '}
              {importResults.filter((row) => row.status === 'skipped').length} skipped
            </p>
            {importResults.some((row) => row.status === 'skipped') && (
              <ul className="audit-list">
                {importResults.filter((row) => row.status === 'skipped').map((row) => (
                  <li key={`${row.rowNumber}-${row.admissionNumber}`}>
                    <strong>Row {row.rowNumber} · {row.admissionNumber || row.email || 'Unknown student'}</strong>
                    <small>{row.message}</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <button
          className="button button-secondary"
          disabled={workingId !== ''}
          onClick={() => void rollbackLatestImport()}
          type="button"
        >
          {workingId === 'student-rollback' ? 'Checking latest batch…' : 'Undo latest import'}
        </button>
      </div>

      <div className="panel admin-account-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Account administration</p>
            <h3>Accounts</h3>
          </div>
        </div>
        {loading ? (
          <p className="empty-state">Loading accounts…</p>
        ) : accounts.length === 0 ? (
          <p className="empty-state">No accounts are available.</p>
        ) : (
          <div className="admin-account-list">
            {accounts.map((account) => (
              <article className="admin-account" key={account.user_id}>
                <div className="admin-account-copy">
                  <strong>{account.full_name}</strong>
                  <span>{account.email}</span>
                  <small>
                    {roleLabel(account.role)}
                    {account.department ? ` · ${account.department}` : ''}
                    {account.admission_year ? ` · Admission ${account.admission_year}` : ''}
                    {account.semester ? ` · Semester ${account.semester}` : ''}
                  </small>
                </div>
                <span className={`report-status report-status-${account.is_suspended ? 'dismissed' : 'resolved'}`}>
                  {account.is_suspended ? 'Suspended' : 'Active'}
                </span>
                {account.user_id !== currentUserId && (
                  <div className="admin-account-actions">
                    <button
                      className="button button-secondary"
                      disabled={workingId === account.user_id}
                      onClick={() => void toggleSuspension(account)}
                      type="button"
                    >
                      {account.is_suspended ? 'Reactivate' : 'Suspend'}
                    </button>
                    <button
                      className="text-button text-button-danger"
                      disabled={workingId === account.user_id}
                      onClick={() => void deleteAccount(account)}
                      type="button"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Audit log</p>
            <h3>Recent account actions</h3>
          </div>
        </div>
        {audit.length === 0 ? (
          <p className="empty-state">No account actions recorded.</p>
        ) : (
          <ul className="audit-list">
            {audit.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.action.replaceAll('_', ' ')} · {entry.target_email}</strong>
                <span>{formatDate(entry.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function TeacherDirectory({ teachers }: { teachers: TeacherDirectoryEntry[] }) {
  return (
    <section className="teacher-directory">
      <div className="panel-heading content-heading">
        <div>
          <p className="eyebrow">Faculty</p>
          <h2>Teacher directory</h2>
        </div>
      </div>
      {teachers.length === 0 ? (
        <div className="panel empty-panel">
          <h3>No teacher profiles yet</h3>
          <p>Teacher profiles will appear here when they are added by a coordinator.</p>
        </div>
      ) : (
        <div className="teacher-grid">
          {teachers.map((teacher) => (
            <article className="panel teacher-card" key={teacher.teacher_id}>
              <span className="teacher-avatar" aria-hidden="true">
                {teacher.full_name.slice(0, 1).toUpperCase()}
              </span>
              <h3>{teacher.full_name}</h3>
              {teacher.title && <p className="teacher-title">{teacher.title}</p>}
              <p className="teacher-department">{teacher.department}</p>
              {teacher.bio && <p className="record-body preserve-lines">{teacher.bio}</p>}
              <div className="teacher-links">
                {teacher.github_url && (
                  <a href={teacher.github_url} rel="noreferrer" target="_blank">GitHub</a>
                )}
                {teacher.linkedin_url && (
                  <a href={teacher.linkedin_url} rel="noreferrer" target="_blank">LinkedIn</a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

type StudentCohort = {
  department: string
  admission_year: number
  student_count: number
}

type CohortStudent = {
  student_id: string
  full_name: string
  current_semester: number
  next_semester: number
}

type CohortMember = {
  student_id: string
  full_name: string
  current_semester: number | null
}

function CohortUpdatesPage({ client }: { client: AppSupabaseClient }) {
  const [cohorts, setCohorts] = useState<StudentCohort[]>([])
  const [selectedKey, setSelectedKey] = useState('')
  const [preview, setPreview] = useState<CohortStudent[]>([])
  const [members, setMembers] = useState<CohortMember[]>([])
  const [excludedIds, setExcludedIds] = useState<string[]>([])
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [individualSemester, setIndividualSemester] = useState('')
  const [individualReason, setIndividualReason] = useState('')
  const [audit, setAudit] = useState<
    { id: string; department: string | null; admission_year: number | null; changes: unknown; reason: string; created_at: string }[]
  >([])
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const selectedCohort = cohorts.find(
    (cohort) => `${cohort.department}|${cohort.admission_year}` === selectedKey,
  )

  const loadCohortsAndAudit = useCallback(async () => {
    try {
      const [cohortResult, auditResult] = await Promise.all([
        client.rpc('list_student_cohorts'),
        client
          .from('semester_update_audit')
          .select('id, department, admission_year, changes, reason, created_at')
          .order('created_at', { ascending: false })
          .limit(10),
      ])
      if (cohortResult.error || auditResult.error) {
        setError(
          [cohortResult.error?.message, auditResult.error?.message]
            .filter(Boolean)
            .join(' · '),
        )
      } else {
        setCohorts(cohortResult.data ?? [])
        setAudit(auditResult.data ?? [])
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load cohort data.')
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    // Load cohort and audit data from Supabase when this page opens.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadCohortsAndAudit()
  }, [loadCohortsAndAudit])

  async function loadPreview() {
    if (!selectedCohort) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const [previewResult, membersResult] = await Promise.all([
        client.rpc('preview_cohort_semester_update', {
          p_department: selectedCohort.department,
          p_admission_year: selectedCohort.admission_year,
        }),
        client.rpc('list_cohort_students', {
          p_department: selectedCohort.department,
          p_admission_year: selectedCohort.admission_year,
        }),
      ])
      if (previewResult.error || membersResult.error) {
        setError([previewResult.error?.message, membersResult.error?.message].filter(Boolean).join(' · '))
        setPreview([])
        setMembers([])
        setExcludedIds([])
      } else {
        setPreview(previewResult.data ?? [])
        setMembers(membersResult.data ?? [])
        setExcludedIds([])
        if (previewResult.data?.length === 0) {
          setNotice('No students in this cohort are eligible to advance a semester.')
        }
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load the cohort preview.')
      setPreview([])
      setMembers([])
      setExcludedIds([])
    } finally {
      setWorking(false)
    }
  }

  async function applyUpdate() {
    if (!selectedCohort) return
    const includedCount = preview.length - excludedIds.length
    if (includedCount < 1) {
      setError('Keep at least one student selected for the semester update.')
      return
    }
    if (!window.confirm(`Advance ${includedCount} student${includedCount === 1 ? '' : 's'} to the next semester?`)) {
      return
    }

    setWorking(true)
    setError('')
    setNotice('')
    try {
      const { error: updateError } = await client.rpc('apply_cohort_semester_update', {
        p_department: selectedCohort.department,
        p_admission_year: selectedCohort.admission_year,
        p_excluded_student_ids: excludedIds,
      })
      if (updateError) {
        setError(updateError.message)
      } else {
        setNotice(`Semester update applied to ${includedCount} student${includedCount === 1 ? '' : 's'}.`)
        setPreview([])
        await loadCohortsAndAudit()
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not apply the semester update.')
    } finally {
      setWorking(false)
    }
  }

  async function applyIndividualUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const newSemester = Number(individualSemester)
    if (!selectedStudentId || !Number.isInteger(newSemester) || newSemester < 1 || newSemester > 12) {
      setError('Choose a student and a valid target semester.')
      return
    }
    if (individualReason.trim().length < 3) {
      setError('Provide a reason of at least 3 characters.')
      return
    }

    setWorking(true)
    setError('')
    setNotice('')
    try {
      const { error: updateError } = await client.rpc('set_individual_student_semester', {
        p_student_id: selectedStudentId,
        p_new_semester: newSemester,
        p_reason: individualReason.trim(),
      })
      if (updateError) {
        setError(updateError.message)
      } else {
        setIndividualReason('')
        setIndividualSemester('')
        setSelectedStudentId('')
        await loadPreview()
        await loadCohortsAndAudit()
        setNotice('Individual semester correction saved and audited.')
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not save the individual correction.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="content-page">
      <div>
        <p className="eyebrow">Coordinator tools</p>
        <h2 className="page-section-title">Advance a student cohort</h2>
        <p className="page-section-copy">
          Select a department and admission year, review the students, and exclude anyone who should not advance.
        </p>
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <div className="panel cohort-selector">
        <label>
          Department and admission year
          <select
            disabled={loading || cohorts.length === 0}
            onChange={(event) => {
              setSelectedKey(event.target.value)
              setPreview([])
              setMembers([])
              setExcludedIds([])
              setError('')
              setNotice('')
            }}
            value={selectedKey}
          >
            <option value="">Choose a cohort</option>
            {cohorts.map((cohort) => {
              const key = `${cohort.department}|${cohort.admission_year}`
              return (
                <option key={key} value={key}>
                  {cohort.department} · Admission {cohort.admission_year} ({cohort.student_count})
                </option>
              )
            })}
          </select>
        </label>
        <button
          className="button button-primary"
          disabled={!selectedCohort || working || loading}
          onClick={() => void loadPreview()}
          type="button"
        >
          {working ? 'Loading…' : 'Preview students'}
        </button>
        {cohorts.length === 0 && !loading && (
          <p className="field-hint">
            Cohorts appear after student profiles include both a department and admission year.
          </p>
        )}
      </div>

      {preview.length > 0 && (
        <div className="panel cohort-preview">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Review before applying</p>
              <h3>{preview.length} eligible students</h3>
            </div>
            <button
              className="button button-primary"
              disabled={working || preview.length === excludedIds.length}
              onClick={() => void applyUpdate()}
              type="button"
            >
              Advance selected
            </button>
          </div>
          <p className="field-hint">Uncheck anyone who should remain in their current semester.</p>
          <div className="cohort-list">
            {preview.map((student) => (
              <label className="cohort-student" key={student.student_id}>
                <input
                  checked={!excludedIds.includes(student.student_id)}
                  onChange={(event) =>
                    setExcludedIds((current) =>
                      event.target.checked
                        ? current.filter((id) => id !== student.student_id)
                        : [...current, student.student_id],
                    )
                  }
                  type="checkbox"
                />
                <span>
                  <strong>{student.full_name}</strong>
                  <small>Semester {student.current_semester} → {student.next_semester}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {selectedCohort && members.length > 0 && (
        <form className="panel individual-semester-form" onSubmit={applyIndividualUpdate}>
          <div>
            <p className="eyebrow">One student</p>
            <h3>Individual semester correction</h3>
          </div>
          <label>
            Student
            <select
              onChange={(event) => setSelectedStudentId(event.target.value)}
              required
              value={selectedStudentId}
            >
              <option value="">Choose a student</option>
              {members.map((student) => (
                <option key={student.student_id} value={student.student_id}>
                  {student.full_name} · {student.current_semester ? `Semester ${student.current_semester}` : 'Semester not set'}
                </option>
              ))}
            </select>
          </label>
          <label>
            New semester
            <select
              onChange={(event) => setIndividualSemester(event.target.value)}
              required
              value={individualSemester}
            >
              <option value="">Choose semester</option>
              {Array.from({ length: 12 }, (_, index) => index + 1).map((semester) => (
                <option key={semester} value={semester}>Semester {semester}</option>
              ))}
            </select>
          </label>
          <label className="field-full">
            Reason (recorded in audit history)
            <input
              maxLength={500}
              minLength={3}
              onChange={(event) => setIndividualReason(event.target.value)}
              required
              value={individualReason}
            />
          </label>
          <button className="button button-secondary" disabled={working} type="submit">
            Save individual correction
          </button>
        </form>
      )}

      <div className="panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Change history</p>
            <h3>Recent semester updates</h3>
          </div>
        </div>
        {audit.length === 0 ? (
          <p className="empty-state">No cohort updates have been recorded.</p>
        ) : (
          <ul className="audit-list">
            {audit.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.department} · Admission {entry.admission_year}</strong>
                <span>
                  {Array.isArray(entry.changes) ? entry.changes.length : 0} students · {formatDate(entry.created_at)}
                </span>
                <small>{entry.reason}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

type ReportDraft = {
  status: BehaviorReport['status']
  resolution_notes: string
}

function BehaviorReportsPage({
  client,
  userId,
  role,
}: {
  client: AppSupabaseClient
  userId: string
  role: AppRole
}) {
  const [reports, setReports] = useState<BehaviorReport[]>([])
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, ReportDraft>>({})
  const [description, setDescription] = useState('')
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null)
  const evidenceInputRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const isMainCoordinator = role === 'main_coordinator'

  const loadReports = useCallback(async () => {
    try {
      const { data, error: reportsError } = await client
        .from('behavior_reports')
        .select('*')
        .order('created_at', { ascending: false })
      if (reportsError) {
        setError(reportsError.message)
      } else {
        setReports(data ?? [])
        setReviewDrafts(
          Object.fromEntries(
            (data ?? []).map((report) => [
              report.id,
              { status: report.status, resolution_notes: report.resolution_notes },
            ]),
          ),
        )
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load behavior reports.')
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    // Load confidential reports from Supabase when this page opens.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadReports()
  }, [loadReports])

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    let uploadedPath: string | null = null
    try {
      if (evidenceFile) {
        uploadedPath = await uploadAttachment(client, 'reports', userId, evidenceFile)
      }
      const { error: insertError } = await client.from('behavior_reports').insert({
        submitted_by: userId,
        description: description.trim(),
        evidence_path: uploadedPath,
      })
      if (insertError) throw insertError
      uploadedPath = null
      setDescription('')
      setEvidenceFile(null)
      if (evidenceInputRef.current) evidenceInputRef.current.value = ''
      setNotice('Your confidential report was submitted to the main coordinators.')
      await loadReports()
    } catch (requestError) {
      const cleanupError = uploadedPath
        ? await removeAttachments(client, [uploadedPath])
        : null
      setError(
        [
          requestError instanceof Error ? requestError.message : 'Could not submit the report.',
          cleanupError ? `Evidence cleanup failed: ${cleanupError}` : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } finally {
      setSaving(false)
    }
  }

  function chooseEvidence(input: HTMLInputElement) {
    const file = input.files?.[0] ?? null
    if (file) {
      const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
      if (!allowedTypes.includes(file.type) || file.size > maxPdfSize) {
        input.value = ''
        setEvidenceFile(null)
        setError('Evidence must be a PDF, JPG, PNG, or WebP file no larger than 10 MB.')
        return
      }
    }
    setError('')
    setEvidenceFile(file)
  }

  async function saveReview(reportId: string) {
    const draft = reviewDrafts[reportId]
    if (!draft) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { error: updateError } = await client
        .from('behavior_reports')
        .update({
          status: draft.status,
          resolution_notes: draft.resolution_notes.trim(),
          reviewed_by: userId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', reportId)
      if (updateError) {
        setError(updateError.message)
      } else {
        setNotice('Report review saved.')
        await loadReports()
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not save report review.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="content-page">
      <div>
        <p className="eyebrow">Coordinator tools</p>
        <h2 className="page-section-title">Confidential behaviour reports</h2>
        <p className="page-section-copy">
          Reports are visible only to the person who submitted them and main coordinators.
        </p>
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <form className="panel report-form" onSubmit={submitReport}>
        <label>
          Report details
          <textarea
            maxLength={10000}
            minLength={1}
            onChange={(event) => setDescription(event.target.value)}
            required
            rows={5}
            value={description}
          />
        </label>
        <label>
          Evidence (optional)
          <input
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(event) => chooseEvidence(event.currentTarget)}
            ref={evidenceInputRef}
            type="file"
          />
          <span className="field-hint">PDF, JPG, PNG, or WebP; up to 10 MB. Stored privately.</span>
        </label>
        {evidenceFile && <p className="field-hint">Selected: {evidenceFile.name}</p>}
        <button className="button button-primary" disabled={saving} type="submit">
          {saving ? 'Submitting…' : 'Submit confidential report'}
        </button>
      </form>

      <div className="report-list">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">{isMainCoordinator ? 'Coordinator review' : 'Your submissions'}</p>
            <h3>{isMainCoordinator ? 'All reports' : 'Report history'}</h3>
          </div>
        </div>
        {loading ? (
          <p className="empty-state">Loading reports…</p>
        ) : reports.length === 0 ? (
          <div className="panel empty-panel">
            <h3>No reports yet</h3>
            <p>Submitted reports will appear here with their review status.</p>
          </div>
        ) : (
          reports.map((report) => {
            const draft = reviewDrafts[report.id] ?? {
              status: report.status,
              resolution_notes: report.resolution_notes,
            }
            return (
              <article className="panel report-card" key={report.id}>
                <div className="record-meta">
                  <span className={`report-status report-status-${report.status}`}>
                    {report.status}
                  </span>
                  <span className="record-date">{formatDate(report.created_at)}</span>
                </div>
                <p className="record-body preserve-lines">{report.description}</p>
                {report.evidence_path && (
                  <PrivateAttachment client={client} kind="evidence" path={report.evidence_path} />
                )}
                {isMainCoordinator && (
                  <div className="report-review">
                    <label>
                      Review status
                      <select
                        onChange={(event) =>
                          setReviewDrafts((current) => ({
                            ...current,
                            [report.id]: {
                              ...draft,
                              status: event.target.value as BehaviorReport['status'],
                            },
                          }))
                        }
                        value={draft.status}
                      >
                        <option value="new">New</option>
                        <option value="reviewing">Reviewing</option>
                        <option value="resolved">Resolved</option>
                        <option value="dismissed">Dismissed</option>
                      </select>
                    </label>
                    <label>
                      Decision notes (optional)
                      <textarea
                        maxLength={5000}
                        onChange={(event) =>
                          setReviewDrafts((current) => ({
                            ...current,
                            [report.id]: {
                              ...draft,
                              resolution_notes: event.target.value,
                            },
                          }))
                        }
                        rows={3}
                        value={draft.resolution_notes}
                      />
                    </label>
                    <button
                      className="button button-secondary"
                      disabled={saving}
                      onClick={() => void saveReview(report.id)}
                      type="button"
                    >
                      Save review
                    </button>
                  </div>
                )}
                {!isMainCoordinator && report.resolution_notes && (
                  <p className="report-resolution">
                    Coordinator response: {report.resolution_notes}
                  </p>
                )}
              </article>
            )
          })
        )}
      </div>
    </section>
  )
}

type ProfilePageProps = {
  admissionNumber: string
  email: string
  form: ProfileForm
  role: AppRole
  saving: boolean
  setForm: (form: ProfileForm) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

function ProfilePage({ admissionNumber, email, form, role, saving, setForm, onSubmit }: ProfilePageProps) {
  return (
    <section className="panel profile-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Your information</p>
          <h2>{role === 'teacher' ? 'Teacher profile' : 'Student profile'}</h2>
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
        {admissionNumber && (
          <label>
            Admission number
            <input disabled value={admissionNumber} />
            <span className="field-hint">Used as your username when signing in.</span>
          </label>
        )}
        <label>
          Department
          <input
            maxLength={120}
            onChange={(event) => setForm({ ...form, department: event.target.value })}
            placeholder="For example, Computer Science"
            required
            value={form.department}
          />
        </label>
        {role === 'teacher' ? (
          <label>
            Title
            <input
              maxLength={100}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="For example, Head of Department"
              value={form.title}
            />
          </label>
        ) : (
          <>
            <label>
              Current semester
              <input
                disabled
                type="text"
                value={form.semester}
              />
              <span className="field-hint">Semester updates are managed by a student coordinator.</span>
            </label>
            <label>
              Admission year
              <input
                max={currentYear}
                min={1950}
                onChange={(event) => setForm({ ...form, admission_year: event.target.value })}
                placeholder="For example, 2024"
                type="number"
                value={form.admission_year}
              />
            </label>
            <label>
              Skills
              <input
                maxLength={500}
                onChange={(event) => setForm({ ...form, skills: event.target.value })}
                placeholder="Separate with commas"
                value={form.skills}
              />
            </label>
            <label>
              Interests
              <input
                maxLength={500}
                onChange={(event) => setForm({ ...form, interests: event.target.value })}
                placeholder="Separate with commas"
                value={form.interests}
              />
            </label>
            <label>
              GitHub profile (optional)
              <input
                autoComplete="url"
                maxLength={300}
                onChange={(event) => setForm({ ...form, github_url: event.target.value })}
                placeholder="https://github.com/username"
                type="url"
                value={form.github_url}
              />
            </label>
            <label>
              LinkedIn profile (optional)
              <input
                autoComplete="url"
                maxLength={300}
                onChange={(event) => setForm({ ...form, linkedin_url: event.target.value })}
                placeholder="https://www.linkedin.com/in/username"
                type="url"
                value={form.linkedin_url}
              />
            </label>
          </>
        )}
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
