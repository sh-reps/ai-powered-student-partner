import { useMemo, useState, type FormEvent } from 'react'
import {
  removeAttachments,
  uploadAttachment,
  useSignedAttachmentUrl,
  validateAttachment,
} from '../lib/attachments'
import {
  ANNOUNCEMENT_EVENT_TYPES,
  type Announcement,
  type AnnouncementEventType,
  type CampusEvent,
} from '../lib/database.types'
import type { AppSupabaseClient } from '../lib/supabase'

type Notice = { kind: 'success' | 'error'; text: string }
type ViewMode = 'browse' | 'calendar'
type SortMode = 'soonest' | 'closing' | 'type' | 'newest'

type AnnouncementsHubProps = {
  announcements: Announcement[]
  canManage: boolean
  client: AppSupabaseClient
  legacyEvents: CampusEvent[]
  userId: string
  viewMode: ViewMode
  onDeleteLegacyEvent: (id: string) => Promise<void>
  onNotice: (notice: Notice | null) => void
  onRefresh: () => Promise<void>
  onViewModeChange: (view: ViewMode) => void
}

type AnnouncementFormState = {
  title: string
  event_type: AnnouncementEventType
  event_at: string
  closing_at: string
  conducted_by: string
  registration_url: string
  chief_guest: string
  venue: string
  body: string
  instructions: string
  posterFile: File | null
  posterPath: string | null
  removePoster: boolean
}

const emptyFormState: AnnouncementFormState = {
  title: '',
  event_type: 'Workshop',
  event_at: '',
  closing_at: '',
  conducted_by: '',
  registration_url: '',
  chief_guest: '',
  venue: '',
  body: '',
  instructions: '',
  posterFile: null,
  posterPath: null,
  removePoster: false,
}

const typeToneIndex: Record<AnnouncementEventType, number> = {
  Workshop: 1,
  Hackathon: 2,
  Webinars: 3,
  'Techfest events': 4,
  Sports: 5,
  Arts: 6,
  Others: 7,
  Talks: 8,
  'College events': 9,
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function formatShortDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  })
}

function toLocalDateTimeInput(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
}

function getCalendarDateKey(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function safeHttpUrl(value: string | null): string | null {
  if (!value) return null
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function isRegistrationClosed(item: Announcement, nowMs: number) {
  if (!item.closing_at) return false
  const closingMs = new Date(item.closing_at).getTime()
  return Number.isFinite(closingMs) && closingMs <= nowMs
}

function closingCountdownLabel(closingIso: string, nowMs: number) {
  const diffMs = new Date(closingIso).getTime() - nowMs
  if (diffMs <= 0) return 'Closed'
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000))
  if (days === 0) return 'Closes today'
  if (days === 1) return 'Closes tomorrow'
  return `Closes in ${days}d`
}

function PosterCardArt({
  client,
  item,
}: {
  client: AppSupabaseClient
  item: Announcement
}) {
  const { url } = useSignedAttachmentUrl(client, item.poster_path)
  const tone = typeToneIndex[item.event_type] ?? 1

  if (url) {
    return <img alt={`${item.title} poster`} className="poster-tile-img" src={url} />
  }

  return (
    <div className={`poster-tile-fallback poster-tone-${tone}`}>
      <span className="poster-fallback-type">{item.event_type}</span>
      <strong className="poster-fallback-title">{item.title}</strong>
      <span className="poster-fallback-meta">{item.conducted_by}</span>
    </div>
  )
}

function PosterTile({
  client,
  item,
  nowMs,
  onSelect,
}: {
  client: AppSupabaseClient
  item: Announcement
  nowMs: number
  onSelect: (item: Announcement) => void
}) {
  const hasLink = Boolean(safeHttpUrl(item.registration_url))
  const closed = isRegistrationClosed(item, nowMs)

  return (
    <button
      className="poster-tile"
      onClick={() => onSelect(item)}
      type="button"
    >
      <div className="poster-tile-media">
        <PosterCardArt client={client} item={item} />
        <span className="poster-tile-badge">{item.event_type}</span>
        {hasLink && (
          <span className={`poster-tile-reg ${closed ? 'poster-tile-reg-closed' : 'poster-tile-reg-open'}`}>
            {closed ? 'Closed' : 'Reg open'}
          </span>
        )}
      </div>
      <div className="poster-tile-caption">
        <strong>{item.title}</strong>
        <span>{formatShortDate(item.event_at)} · {formatTime(item.event_at)}</span>
        <small>{item.conducted_by}</small>
      </div>
    </button>
  )
}

export function AnnouncementsHub({
  announcements,
  canManage,
  client,
  legacyEvents,
  userId,
  viewMode,
  onDeleteLegacyEvent,
  onNotice,
  onRefresh,
  onViewModeChange,
}: AnnouncementsHubProps) {
  const [selectedType, setSelectedType] = useState<'All' | AnnouncementEventType>('All')
  const [sortBy, setSortBy] = useState<SortMode>('soonest')
  const [detailItem, setDetailItem] = useState<Announcement | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<Announcement | null>(null)
  const [form, setForm] = useState<AnnouncementFormState>(emptyFormState)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [workingId, setWorkingId] = useState('')
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectionNote, setRejectionNote] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  const approved = useMemo(
    () => announcements.filter((item) => item.status === 'approved'),
    [announcements],
  )
  const pendingList = useMemo(
    () => announcements.filter((item) => item.status === 'pending'),
    [announcements],
  )
  const mySubmissions = useMemo(
    () =>
      announcements.filter(
        (item) => item.created_by === userId && item.status !== 'approved',
      ),
    [announcements, userId],
  )

  const eventsThisWeek = useMemo(() => {
    const today = new Date(nowMs)
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
    const endOfWeek = startOfToday + 7 * 24 * 60 * 60 * 1000
    return approved
      .filter((item) => {
        const eventMs = new Date(item.event_at).getTime()
        return eventMs >= startOfToday && eventMs <= endOfWeek
      })
      .sort((a, b) => new Date(a.event_at).getTime() - new Date(b.event_at).getTime())
  }, [approved, nowMs])

  const registrationOpen = useMemo(() => {
    return approved
      .filter((item) => safeHttpUrl(item.registration_url) && !isRegistrationClosed(item, nowMs))
      .sort((a, b) => {
        if (a.closing_at && b.closing_at) {
          return new Date(a.closing_at).getTime() - new Date(b.closing_at).getTime()
        }
        if (a.closing_at) return -1
        if (b.closing_at) return 1
        return new Date(a.event_at).getTime() - new Date(b.event_at).getTime()
      })
  }, [approved, nowMs])

  const filteredGrid = useMemo(() => {
    const base =
      selectedType === 'All'
        ? approved
        : approved.filter((item) => item.event_type === selectedType)

    return [...base].sort((a, b) => {
      if (sortBy === 'type') {
        const typeCmp = a.event_type.localeCompare(b.event_type)
        if (typeCmp !== 0) return typeCmp
      }
      if (sortBy === 'closing') {
        const aOpen = Boolean(safeHttpUrl(a.registration_url)) && !isRegistrationClosed(a, nowMs)
        const bOpen = Boolean(safeHttpUrl(b.registration_url)) && !isRegistrationClosed(b, nowMs)
        if (aOpen !== bOpen) return aOpen ? -1 : 1
        if (a.closing_at && b.closing_at) {
          return new Date(a.closing_at).getTime() - new Date(b.closing_at).getTime()
        }
        if (a.closing_at) return -1
        if (b.closing_at) return 1
      }
      if (sortBy === 'newest') {
        return new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
      }
      return new Date(a.event_at).getTime() - new Date(b.event_at).getTime()
    })
  }, [approved, nowMs, selectedType, sortBy])

  function openNewModal() {
    setNowMs(Date.now())
    setEditingItem(null)
    setForm(emptyFormState)
    setFormError('')
    setFormOpen(true)
  }

  function openEditModal(item: Announcement) {
    setNowMs(Date.now())
    setDetailItem(null)
    setEditingItem(item)
    setForm({
      title: item.title,
      event_type: item.event_type,
      event_at: toLocalDateTimeInput(item.event_at),
      closing_at: toLocalDateTimeInput(item.closing_at),
      conducted_by: item.conducted_by,
      registration_url: item.registration_url ?? '',
      chief_guest: item.chief_guest ?? '',
      venue: item.venue ?? '',
      body: item.body,
      instructions: item.instructions ?? '',
      posterFile: null,
      posterPath: item.poster_path,
      removePoster: false,
    })
    setFormError('')
    setFormOpen(true)
  }

  function selectPosterFile(file: File | null) {
    if (file) {
      const error = validateAttachment(file, 'poster')
      if (error) {
        setFormError(error)
        return
      }
    }
    setFormError('')
    setForm((current) => ({
      ...current,
      posterFile: file,
      removePoster: false,
    }))
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    onNotice(null)

    const eventDate = new Date(form.event_at)
    if (Number.isNaN(eventDate.getTime())) {
      setFormError('Enter a valid event date and time.')
      return
    }

    let closingIso: string | null = null
    if (form.closing_at.trim()) {
      const closingDate = new Date(form.closing_at)
      if (Number.isNaN(closingDate.getTime())) {
        setFormError('Enter a valid closing date and time.')
        return
      }
      closingIso = closingDate.toISOString()
    }

    const rawUrl = form.registration_url.trim()
    const normalizedUrl = rawUrl ? safeHttpUrl(rawUrl) : null
    if (rawUrl && !normalizedUrl) {
      setFormError('Registration link must start with https:// or http://.')
      return
    }

    setSaving(true)
    const uploadedPaths: string[] = []
    const previousPaths: string[] = []

    try {
      let posterPath = form.removePoster ? null : form.posterPath
      if (form.posterFile) {
        posterPath = await uploadAttachment(client, 'announcements', userId, form.posterFile)
        uploadedPaths.push(posterPath)
      }
      if (editingItem && editingItem.poster_path && editingItem.poster_path !== posterPath) {
        previousPaths.push(editingItem.poster_path)
      }

      const payload = {
        title: form.title.trim(),
        event_type: form.event_type,
        event_at: eventDate.toISOString(),
        closing_at: closingIso,
        conducted_by: form.conducted_by.trim(),
        registration_url: normalizedUrl,
        chief_guest: form.chief_guest.trim() || null,
        venue: form.venue.trim() || null,
        body: form.body.trim(),
        instructions: form.instructions.trim() || null,
        poster_path: posterPath,
      }

      const result = editingItem
        ? await client
            .from('announcements')
            .update(payload)
            .eq('id', editingItem.id)
            .select('id')
            .maybeSingle()
        : await client
            .from('announcements')
            .insert({
              ...payload,
              created_by: userId,
              status: canManage ? 'approved' : 'pending',
            })
            .select('id')
            .maybeSingle()

      if (result.error || !result.data) {
        const cleanupError = await removeAttachments(client, uploadedPaths)
        setFormError(
          [
            result.error?.message ?? 'Could not save announcement.',
            cleanupError ? `Uploaded poster cleanup failed: ${cleanupError}` : '',
          ]
            .filter(Boolean)
            .join(' '),
        )
        return
      }

      const cleanupError = await removeAttachments(client, previousPaths)
      setFormOpen(false)
      setEditingItem(null)
      setForm(emptyFormState)
      setNowMs(Date.now())
      onNotice(
        cleanupError
          ? {
              kind: 'error',
              text: `Saved, but the old poster could not be removed: ${cleanupError}`,
            }
          : {
              kind: 'success',
              text: editingItem
                ? 'Announcement updated.'
                : canManage
                  ? 'Announcement published.'
                  : 'Submitted for coordinator approval.',
            },
      )
      await onRefresh()
    } catch (requestError) {
      await removeAttachments(client, uploadedPaths)
      setFormError(
        requestError instanceof Error ? requestError.message : 'Could not save announcement.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(item: Announcement) {
    if (!window.confirm(`Delete "${item.title}"? This cannot be undone.`)) return
    setWorkingId(item.id)
    onNotice(null)

    try {
      const { data, error } = await client
        .from('announcements')
        .delete()
        .eq('id', item.id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Announcement was not deleted. Refresh and try again.')

      const cleanupError = item.poster_path
        ? await removeAttachments(client, [item.poster_path])
        : null
      if (detailItem?.id === item.id) setDetailItem(null)
      onNotice(
        cleanupError
          ? { kind: 'error', text: `Deleted, but poster cleanup failed: ${cleanupError}` }
          : { kind: 'success', text: 'Announcement deleted.' },
      )
      await onRefresh()
    } catch (requestError) {
      onNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not delete announcement.',
      })
    } finally {
      setWorkingId('')
    }
  }

  async function handleApprove(item: Announcement) {
    setWorkingId(item.id)
    onNotice(null)
    try {
      const { data, error } = await client
        .from('announcements')
        .update({ status: 'approved', rejection_reason: '' })
        .eq('id', item.id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Could not approve announcement.')
      if (detailItem?.id === item.id) setDetailItem(null)
      setNowMs(Date.now())
      onNotice({ kind: 'success', text: `"${item.title}" is now live.` })
      await onRefresh()
    } catch (requestError) {
      onNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not approve announcement.',
      })
    } finally {
      setWorkingId('')
    }
  }

  async function handleReject(item: Announcement) {
    setWorkingId(item.id)
    onNotice(null)
    try {
      const { data, error } = await client
        .from('announcements')
        .update({
          status: 'rejected',
          rejection_reason: rejectionNote.trim(),
        })
        .eq('id', item.id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Could not reject announcement.')
      setRejectingId(null)
      setRejectionNote('')
      if (detailItem?.id === item.id) setDetailItem(null)
      onNotice({ kind: 'success', text: `"${item.title}" marked as rejected.` })
      await onRefresh()
    } catch (requestError) {
      onNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not reject announcement.',
      })
    } finally {
      setWorkingId('')
    }
  }

  return (
    <section className="announcements-hub">
      <div className="panel-heading content-heading hub-header">
        <div>
          <p className="eyebrow">Campus events &amp; notices</p>
          <h2>Announcements</h2>
        </div>
        <div className="hub-controls">
          {canManage && pendingList.length > 0 && (
            <span className="pending-count-pill">
              {pendingList.length} awaiting approval
            </span>
          )}
          <div className="view-switch" role="tablist" aria-label="Announcements view">
            <button
              aria-selected={viewMode === 'browse'}
              className={`view-switch-btn${viewMode === 'browse' ? ' view-switch-btn-active' : ''}`}
              onClick={() => onViewModeChange('browse')}
              role="tab"
              type="button"
            >
              Browse
            </button>
            <button
              aria-selected={viewMode === 'calendar'}
              className={`view-switch-btn${viewMode === 'calendar' ? ' view-switch-btn-active' : ''}`}
              onClick={() => onViewModeChange('calendar')}
              role="tab"
              type="button"
            >
              Calendar
            </button>
          </div>
        </div>
      </div>

      {canManage && pendingList.length > 0 && (
        <section className="panel approval-queue-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Coordinator review</p>
              <h3>Pending student submissions</h3>
            </div>
          </div>
          <div className="approval-list">
            {pendingList.map((item) => (
              <article className="approval-card" key={item.id}>
                <div className="approval-card-copy">
                  <div className="record-meta">
                    <span className="record-tag">{item.event_type}</span>
                    <span className="record-date">
                      By {item.submitted_by_name || 'Student'} · Event {formatDateTime(item.event_at)}
                    </span>
                  </div>
                  <strong>{item.title}</strong>
                  <p>{item.conducted_by}{item.venue ? ` · ${item.venue}` : ''}</p>
                </div>
                <div className="approval-actions">
                  <button
                    className="button button-secondary"
                    onClick={() => setDetailItem(item)}
                    type="button"
                  >
                    Preview
                  </button>
                  <button
                    className="button button-secondary"
                    onClick={() => openEditModal(item)}
                    type="button"
                  >
                    Edit
                  </button>
                  <button
                    className="button button-primary"
                    disabled={workingId === item.id}
                    onClick={() => void handleApprove(item)}
                    type="button"
                  >
                    {workingId === item.id ? 'Saving…' : 'Approve'}
                  </button>
                  <button
                    className="text-button text-button-danger"
                    disabled={workingId === item.id}
                    onClick={() => {
                      setRejectingId((current) => (current === item.id ? null : item.id))
                      setRejectionNote('')
                    }}
                    type="button"
                  >
                    Reject
                  </button>
                </div>
                {rejectingId === item.id && (
                  <div className="approval-reject-box">
                    <input
                      maxLength={500}
                      onChange={(event) => setRejectionNote(event.target.value)}
                      placeholder="Optional note for the student (why it was rejected)"
                      value={rejectionNote}
                    />
                    <button
                      className="button button-secondary"
                      disabled={workingId === item.id}
                      onClick={() => void handleReject(item)}
                      type="button"
                    >
                      Confirm reject
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {!canManage && mySubmissions.length > 0 && (
        <section className="panel approval-queue-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Your requests</p>
              <h3>My submissions</h3>
            </div>
          </div>
          <div className="approval-list">
            {mySubmissions.map((item) => (
              <article className="approval-card" key={item.id}>
                <div className="approval-card-copy">
                  <div className="record-meta">
                    <span className={`submission-status submission-status-${item.status}`}>
                      {item.status === 'pending' ? 'Pending approval' : 'Rejected'}
                    </span>
                    <span className="record-date">{item.event_type} · {formatDateTime(item.event_at)}</span>
                  </div>
                  <strong>{item.title}</strong>
                  {item.status === 'rejected' && item.rejection_reason && (
                    <p className="submission-reason">Note: {item.rejection_reason}</p>
                  )}
                </div>
                <div className="approval-actions">
                  <button
                    className="button button-secondary"
                    onClick={() => setDetailItem(item)}
                    type="button"
                  >
                    View
                  </button>
                  {item.status === 'pending' && (
                    <button
                      className="button button-secondary"
                      onClick={() => openEditModal(item)}
                      type="button"
                    >
                      Edit
                    </button>
                  )}
                  <button
                    className="text-button text-button-danger"
                    disabled={workingId === item.id}
                    onClick={() => void handleDelete(item)}
                    type="button"
                  >
                    {item.status === 'pending' ? 'Withdraw' : 'Delete'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {viewMode === 'calendar' ? (
        <AnnouncementsCalendarView
          announcements={approved}
          canManage={canManage}
          legacyEvents={legacyEvents}
          nowMs={nowMs}
          onDeleteLegacyEvent={onDeleteLegacyEvent}
          onSelectAnnouncement={(item) => setDetailItem(item)}
        />
      ) : approved.length === 0 ? (
        <div className="panel empty-panel">
          <span className="empty-icon" aria-hidden="true">＋</span>
          <h3>No announcements published yet</h3>
          <p>
            {canManage
              ? 'Use the + button at the bottom right to publish the first announcement.'
              : 'Use the + button at the bottom right to submit an announcement for coordinator approval.'}
          </p>
        </div>
      ) : (
        <div className="netflix-sections">
          <section className="shelf-section">
            <div className="shelf-heading">
              <div>
                <p className="eyebrow">Coming right up</p>
                <h3>Events this week</h3>
              </div>
              <span className="shelf-count">{eventsThisWeek.length}</span>
            </div>
            {eventsThisWeek.length === 0 ? (
              <p className="panel shelf-empty">No events scheduled in the next 7 days.</p>
            ) : (
              <div className="poster-rail">
                {eventsThisWeek.map((item) => (
                  <PosterTile
                    client={client}
                    item={item}
                    key={item.id}
                    nowMs={nowMs}
                    onSelect={setDetailItem}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="shelf-section">
            <div className="shelf-heading">
              <div>
                <p className="eyebrow">Sign up now</p>
                <h3>Registration open</h3>
              </div>
              <span className="shelf-count">{registrationOpen.length}</span>
            </div>
            {registrationOpen.length === 0 ? (
              <p className="panel shelf-empty">No open registration links right now.</p>
            ) : (
              <div className="poster-rail">
                {registrationOpen.map((item) => (
                  <PosterTile
                    client={client}
                    item={item}
                    key={item.id}
                    nowMs={nowMs}
                    onSelect={setDetailItem}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="shelf-section">
            <div className="browse-toolbar">
              <div>
                <p className="eyebrow">Explore all</p>
                <h3>All announcements</h3>
              </div>
              <label className="sort-control">
                <span>Sort</span>
                <select
                  aria-label="Sort announcements"
                  onChange={(event) => setSortBy(event.target.value as SortMode)}
                  value={sortBy}
                >
                  <option value="soonest">Soonest event</option>
                  <option value="closing">Registration closing soon</option>
                  <option value="type">Event type (A–Z)</option>
                  <option value="newest">Newest posted</option>
                </select>
              </label>
            </div>

            <div className="type-filter-row" role="group" aria-label="Filter by event type">
              <button
                aria-pressed={selectedType === 'All'}
                className={`type-pill${selectedType === 'All' ? ' type-pill-active' : ''}`}
                onClick={() => setSelectedType('All')}
                type="button"
              >
                All
              </button>
              {ANNOUNCEMENT_EVENT_TYPES.map((typeName) => (
                <button
                  aria-pressed={selectedType === typeName}
                  className={`type-pill${selectedType === typeName ? ' type-pill-active' : ''}`}
                  key={typeName}
                  onClick={() => setSelectedType(typeName)}
                  type="button"
                >
                  {typeName}
                </button>
              ))}
            </div>

            {filteredGrid.length === 0 ? (
              <p className="panel shelf-empty">
                No announcements match the {selectedType} category yet.
              </p>
            ) : (
              <div className="poster-grid">
                {filteredGrid.map((item) => (
                  <PosterTile
                    client={client}
                    item={item}
                    key={item.id}
                    nowMs={nowMs}
                    onSelect={setDetailItem}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <button
        aria-label={canManage ? 'Add announcement' : 'Submit announcement for approval'}
        className="fab-add-button"
        onClick={openNewModal}
        title={canManage ? 'Publish announcement' : 'Submit announcement for approval'}
        type="button"
      >
        <span aria-hidden="true">+</span>
      </button>

      {detailItem && (
        <AnnouncementDetailModal
          canManage={canManage}
          client={client}
          item={detailItem}
          nowMs={nowMs}
          userId={userId}
          working={workingId === detailItem.id}
          onApprove={() => void handleApprove(detailItem)}
          onClose={() => setDetailItem(null)}
          onDelete={() => void handleDelete(detailItem)}
          onEdit={() => openEditModal(detailItem)}
        />
      )}

      {formOpen && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !saving) setFormOpen(false)
          }}
        >
          <section
            aria-labelledby="announcement-form-title"
            aria-modal="true"
            className="panel modal-card modal-card-wide"
            role="dialog"
          >
            <div className="panel-heading">
              <div>
                <p className="eyebrow">
                  {canManage ? 'Coordinator post' : 'Student submission'}
                </p>
                <h3 id="announcement-form-title">
                  {editingItem
                    ? 'Edit announcement'
                    : canManage
                      ? 'Publish announcement'
                      : 'Submit announcement for approval'}
                </h3>
              </div>
              <button
                className="text-button"
                disabled={saving}
                onClick={() => setFormOpen(false)}
                type="button"
              >
                Close
              </button>
            </div>

            {!canManage && !editingItem && (
              <p className="field-hint">
                Students cannot post directly. A coordinator or teacher will review and approve
                your announcement before it appears publicly.
              </p>
            )}
            {formError && <p className="notice notice-error" role="alert">{formError}</p>}

            <form className="form-grid" onSubmit={(event) => void handleSave(event)}>
              <label className="field-full">
                Title
                <input
                  maxLength={200}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, title: event.target.value }))
                  }
                  required
                  value={form.title}
                />
              </label>

              <label>
                Event type
                <select
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      event_type: event.target.value as AnnouncementEventType,
                    }))
                  }
                  required
                  value={form.event_type}
                >
                  {ANNOUNCEMENT_EVENT_TYPES.map((typeName) => (
                    <option key={typeName} value={typeName}>
                      {typeName}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Conducted by
                <input
                  maxLength={150}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, conducted_by: event.target.value }))
                  }
                  placeholder="Department, club, or organizer"
                  required
                  value={form.conducted_by}
                />
              </label>

              <label>
                Date and time of event
                <input
                  onChange={(event) =>
                    setForm((current) => ({ ...current, event_at: event.target.value }))
                  }
                  required
                  type="datetime-local"
                  value={form.event_at}
                />
              </label>

              <label>
                Closing date (optional)
                <input
                  onChange={(event) =>
                    setForm((current) => ({ ...current, closing_at: event.target.value }))
                  }
                  type="datetime-local"
                  value={form.closing_at}
                />
              </label>

              <label className="field-full">
                Registration link (optional)
                <input
                  onChange={(event) =>
                    setForm((current) => ({ ...current, registration_url: event.target.value }))
                  }
                  placeholder="https://..."
                  type="url"
                  value={form.registration_url}
                />
              </label>

              <label>
                Venue (optional)
                <input
                  maxLength={200}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, venue: event.target.value }))
                  }
                  value={form.venue}
                />
              </label>

              <label>
                Chief guest (optional)
                <input
                  maxLength={150}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, chief_guest: event.target.value }))
                  }
                  value={form.chief_guest}
                />
              </label>

              <label className="field-full">
                Message
                <textarea
                  maxLength={10000}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, body: event.target.value }))
                  }
                  required
                  rows={4}
                  value={form.body}
                />
              </label>

              <label className="field-full">
                Instructions (optional)
                <textarea
                  maxLength={5000}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, instructions: event.target.value }))
                  }
                  placeholder="Prerequisites, reporting rules, or items to bring"
                  rows={3}
                  value={form.instructions}
                />
              </label>

              <label className="field-full">
                Poster image (optional)
                <input
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) =>
                    selectPosterFile(event.currentTarget.files?.[0] ?? null)
                  }
                  type="file"
                />
                <span className="field-hint">
                  JPG, PNG, or WebP, up to 5 MB. A styled title card is used if left blank.
                </span>
              </label>

              {form.posterPath && !form.posterFile && (
                <div className="field-full">
                  <label className="attachment-remove">
                    <input
                      checked={form.removePoster}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          removePoster: event.target.checked,
                        }))
                      }
                      type="checkbox"
                    />
                    Remove existing poster image
                  </label>
                </div>
              )}

              <div className="field-full form-actions">
                <button className="button button-primary" disabled={saving} type="submit">
                  {saving
                    ? 'Saving…'
                    : editingItem
                      ? 'Save changes'
                      : canManage
                        ? 'Publish announcement'
                        : 'Submit for approval'}
                </button>
                <button
                  className="button button-secondary"
                  disabled={saving}
                  onClick={() => setFormOpen(false)}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  )
}

function AnnouncementDetailModal({
  canManage,
  client,
  item,
  nowMs,
  userId,
  working,
  onApprove,
  onClose,
  onDelete,
  onEdit,
}: {
  canManage: boolean
  client: AppSupabaseClient
  item: Announcement
  nowMs: number
  userId: string
  working: boolean
  onApprove: () => void
  onClose: () => void
  onDelete: () => void
  onEdit: () => void
}) {
  const { url: posterUrl } = useSignedAttachmentUrl(client, item.poster_path)
  const regUrl = safeHttpUrl(item.registration_url)
  const closed = isRegistrationClosed(item, nowMs)
  const canEditOwnPending = !canManage && item.created_by === userId && item.status === 'pending'
  const canDeleteOwnUnapproved =
    !canManage && item.created_by === userId && item.status !== 'approved'

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <article
        aria-labelledby="detail-modal-title"
        aria-modal="true"
        className="panel modal-card detail-modal"
        role="dialog"
      >
        <div className="detail-modal-hero">
          {posterUrl ? (
            <img alt={`${item.title} poster`} className="detail-modal-poster" src={posterUrl} />
          ) : (
            <div className={`detail-modal-fallback poster-tone-${typeToneIndex[item.event_type] ?? 1}`}>
              <span>{item.event_type}</span>
              <h3>{item.title}</h3>
            </div>
          )}
          <button
            aria-label="Close details"
            className="detail-modal-close"
            onClick={onClose}
            type="button"
          >
            ✕
          </button>
        </div>

        <div className="detail-modal-body">
          <div className="record-meta">
            <span className="record-tag">{item.event_type}</span>
            {item.status !== 'approved' && (
              <span className={`submission-status submission-status-${item.status}`}>
                {item.status === 'pending' ? 'Pending approval' : 'Rejected'}
              </span>
            )}
          </div>

          <h2 id="detail-modal-title">{item.title}</h2>

          <dl className="detail-meta-grid">
            <div>
              <dt>Event date &amp; time</dt>
              <dd>{formatDateTime(item.event_at)}</dd>
            </div>
            <div>
              <dt>Conducted by</dt>
              <dd>{item.conducted_by}</dd>
            </div>
            {item.closing_at && (
              <div>
                <dt>Registration closes</dt>
                <dd>{formatDateTime(item.closing_at)}</dd>
              </div>
            )}
            {item.venue && (
              <div>
                <dt>Venue</dt>
                <dd>{item.venue}</dd>
              </div>
            )}
            {item.chief_guest && (
              <div>
                <dt>Chief guest</dt>
                <dd>{item.chief_guest}</dd>
              </div>
            )}
          </dl>

          <div className="detail-copy-block">
            <h4>Details</h4>
            <p className="preserve-lines">{item.body}</p>
          </div>

          {item.instructions && (
            <div className="detail-copy-block">
              <h4>Instructions</h4>
              <p className="preserve-lines">{item.instructions}</p>
            </div>
          )}

          {item.status === 'rejected' && item.rejection_reason && (
            <p className="notice notice-error">Rejection note: {item.rejection_reason}</p>
          )}
        </div>

        <div className="detail-modal-footer">
          <div className="detail-modal-manage">
            {canManage && item.status === 'pending' && (
              <button
                className="button button-primary"
                disabled={working}
                onClick={onApprove}
                type="button"
              >
                Approve
              </button>
            )}
            {(canManage || canEditOwnPending) && (
              <button className="button button-secondary" onClick={onEdit} type="button">
                Edit
              </button>
            )}
            {(canManage || canDeleteOwnUnapproved) && (
              <button
                className="text-button text-button-danger"
                disabled={working}
                onClick={onDelete}
                type="button"
              >
                {canManage ? 'Delete' : 'Withdraw'}
              </button>
            )}
          </div>

          {regUrl && (
            closed ? (
              <button className="button button-primary" disabled type="button">
                Registration closed
              </button>
            ) : (
              <a
                className="button button-primary"
                href={regUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                Register <span aria-hidden="true">↗</span>
              </a>
            )
          )}
        </div>
      </article>
    </div>
  )
}

function AnnouncementsCalendarView({
  announcements,
  canManage,
  legacyEvents,
  nowMs,
  onDeleteLegacyEvent,
  onSelectAnnouncement,
}: {
  announcements: Announcement[]
  canManage: boolean
  legacyEvents: CampusEvent[]
  nowMs: number
  onDeleteLegacyEvent: (id: string) => Promise<void>
  onSelectAnnouncement: (item: Announcement) => void
}) {
  const [initialDate] = useState(() => {
    const now = new Date()
    const upcoming = announcements
      .filter((item) => new Date(item.event_at).getTime() >= now.getTime())
      .sort((a, b) => new Date(a.event_at).getTime() - new Date(b.event_at).getTime())[0]
    if (upcoming) return new Date(upcoming.event_at)
    const legacy = legacyEvents.find((item) => new Date(item.starts_at) >= now)
    return legacy ? new Date(legacy.starts_at) : now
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

  type DayEntry =
    | { kind: 'announcement'; sortMs: number; item: Announcement }
    | { kind: 'legacy'; sortMs: number; item: CampusEvent }

  const entriesByDate = useMemo(() => {
    const map = new Map<string, DayEntry[]>()
    for (const item of announcements) {
      const key = getCalendarDateKey(new Date(item.event_at))
      map.set(key, [
        ...(map.get(key) ?? []),
        { kind: 'announcement', sortMs: new Date(item.event_at).getTime(), item },
      ])
    }
    for (const item of legacyEvents) {
      const key = getCalendarDateKey(new Date(item.starts_at))
      map.set(key, [
        ...(map.get(key) ?? []),
        { kind: 'legacy', sortMs: new Date(item.starts_at).getTime(), item },
      ])
    }
    for (const [key, list] of map.entries()) {
      map.set(
        key,
        [...list].sort((a, b) => a.sortMs - b.sortMs),
      )
    }
    return map
  }, [announcements, legacyEvents])

  const closingSoon = useMemo(() => {
    return announcements
      .filter((item) => {
        if (!item.closing_at) return false
        return new Date(item.closing_at).getTime() > nowMs
      })
      .sort(
        (a, b) =>
          new Date(a.closing_at as string).getTime() - new Date(b.closing_at as string).getTime(),
      )
      .slice(0, 6)
  }, [announcements, nowMs])

  const selectedEntries = entriesByDate.get(getCalendarDateKey(selectedDate)) ?? []
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

  function showMonth(offset: number) {
    const nextMonth = new Date(year, month + offset, 1)
    const firstMatch = announcements.find((item) => {
      const d = new Date(item.event_at)
      return d.getFullYear() === nextMonth.getFullYear() && d.getMonth() === nextMonth.getMonth()
    })
    setVisibleMonth(nextMonth)
    setSelectedDate(firstMatch ? new Date(firstMatch.event_at) : nextMonth)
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
            const dayEntries = entriesByDate.get(dateKey) ?? []
            const isCurrentMonth = date.getMonth() === month
            const isSelected = dateKey === getCalendarDateKey(selectedDate)
            const isToday = dateKey === todayKey

            return (
              <button
                aria-label={`${date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${dayEntries.length > 0 ? `, ${dayEntries.length} scheduled` : ''}`}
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
                {dayEntries.length > 0 && (
                  <span aria-hidden="true" className="calendar-event-indicator">
                    {dayEntries.length > 1 ? dayEntries.length : ''}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <p className="calendar-legend">
          <span aria-hidden="true" className="calendar-event-indicator" />
          Dates with events happening
        </p>
      </div>

      <div className="calendar-side-column">
        <section className="panel closing-soon-panel">
          <div className="calendar-agenda-heading">
            <div>
              <p className="eyebrow">Deadlines ahead</p>
              <h3>Closing soon</h3>
            </div>
            <span className="agenda-count">{closingSoon.length} upcoming</span>
          </div>
          {closingSoon.length === 0 ? (
            <p className="empty-state">No upcoming registration deadlines.</p>
          ) : (
            <ul className="closing-soon-list">
              {closingSoon.map((item) => (
                <li key={item.id}>
                  <button
                    className="closing-soon-item"
                    onClick={() => onSelectAnnouncement(item)}
                    type="button"
                  >
                    <div>
                      <strong>{item.title}</strong>
                      <span>
                        {item.event_type} · Event {formatShortDate(item.event_at)}
                      </span>
                    </div>
                    <span className="closing-badge">
                      {closingCountdownLabel(item.closing_at as string, nowMs)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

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
              {selectedEntries.length} {selectedEntries.length === 1 ? 'event' : 'events'}
            </span>
          </div>

          {selectedEntries.length === 0 ? (
            <div className="panel calendar-empty">
              <p>No events scheduled for this day.</p>
              <span>Select another highlighted date or check Browse for all announcements.</span>
            </div>
          ) : (
            <div className="record-list">
              {selectedEntries.map((entry) =>
                entry.kind === 'announcement' ? (
                  <article className="panel record-card" key={`a-${entry.item.id}`}>
                    <div className="record-meta">
                      <span className="record-tag">{entry.item.event_type}</span>
                      <span className="record-date">{formatTime(entry.item.event_at)}</span>
                    </div>
                    <h3>{entry.item.title}</h3>
                    <p className="record-subtitle">
                      {entry.item.conducted_by}
                      {entry.item.venue ? ` · ${entry.item.venue}` : ''}
                    </p>
                    <p className="record-body preserve-lines">{entry.item.body}</p>
                    <button
                      className="text-button"
                      onClick={() => onSelectAnnouncement(entry.item)}
                      type="button"
                    >
                      View details &amp; register →
                    </button>
                  </article>
                ) : (
                  <article className="panel record-card" key={`e-${entry.item.id}`}>
                    <div className="record-meta">
                      <span className="record-tag">CAMPUS EVENT</span>
                      <span className="record-date">{formatTime(entry.item.starts_at)}</span>
                      {canManage && (
                        <button
                          className="text-button text-button-danger"
                          onClick={() => void onDeleteLegacyEvent(entry.item.id)}
                          type="button"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                    <h3>{entry.item.title}</h3>
                    {entry.item.location && <p className="record-subtitle">{entry.item.location}</p>}
                    <p className="record-body preserve-lines">{entry.item.details}</p>
                  </article>
                ),
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
