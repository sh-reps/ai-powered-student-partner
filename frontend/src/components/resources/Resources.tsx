import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import type {
  AppRole,
  Course,
  Department,
  Resource,
  ResourceBatch,
  ResourceStatus,
  ResourceType,
} from '../../lib/database.types'
import type { AppSupabaseClient } from '../../lib/supabase'
import ResourceFile from './ResourceFile'
import './resources.css'

type ResourcesProps = {
  client: AppSupabaseClient
  role: AppRole
  user: User
}

type ResourceView = 'browse' | 'my-uploads' | 'pending'
type Notice = { kind: 'success' | 'error'; text: string }
type ResourceDraft = {
  batch: ResourceBatch | ''
  department: string
  semester: string
  code: string
  name: string
  type: ResourceType
  title: string
  file: File | null
}
type ResourceDraftField = Exclude<keyof ResourceDraft, 'file'>

const batches: ResourceBatch[] = ['2019', '2024']
const semesters = [1, 2, 3, 4, 5, 6, 7, 8]
const resourceTypes: { value: ResourceType; label: string }[] = [
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'notes', label: 'Notes' },
  { value: 'pyq', label: 'PYQ' },
]
const maxPdfSize = 10 * 1024 * 1024

const emptyDraft: ResourceDraft = {
  batch: '',
  department: '',
  semester: '',
  code: '',
  name: '',
  type: 'notes',
  title: '',
  file: null,
}

function validatePdf(file: File) {
  if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf')) {
    return 'Choose a PDF file.'
  }
  if (file.size > maxPdfSize) return 'PDF files must be 10 MB or smaller.'
  return null
}

function safeFileName(file: File) {
  return file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'resource.pdf'
}

function getDepartmentName(course: Course | undefined, departments: Department[]) {
  return departments.find((department) => department.id === course?.department_id)?.name ?? ''
}

function ResourceCard({
  client,
  resource,
  course,
  departmentName,
  canManage,
  canReview,
  rejecting,
  rejectionReason,
  onEdit,
  onDelete,
  onApprove,
  onStartReject,
  onRejectReasonChange,
  onCancelReject,
  onConfirmReject,
}: {
  client: AppSupabaseClient
  resource: Resource
  course?: Course
  departmentName: string
  canManage: boolean
  canReview: boolean
  rejecting: boolean
  rejectionReason: string
  onEdit: () => void
  onDelete: () => void
  onApprove: () => void
  onStartReject: () => void
  onRejectReasonChange: (reason: string) => void
  onCancelReject: () => void
  onConfirmReject: () => void
}) {
  const typeLabel = resourceTypes.find((item) => item.value === resource.type)?.label ?? resource.type

  return (
    <article className="panel resource-card">
      <div className="resource-card-heading">
        <div className="resource-card-meta">
          <span className="resource-tag">{typeLabel}</span>
          <span className={`resource-status resource-status-${resource.status}`}>
            {resource.status}
          </span>
        </div>
        {canManage && (
          <div className="resource-card-actions">
            <button className="text-button" onClick={onEdit} type="button">Edit</button>
            <button className="text-button resource-delete-button" onClick={onDelete} type="button">
              Delete
            </button>
          </div>
        )}
      </div>
      <h3>{resource.title}</h3>
      <p className="resource-card-course">
        {course ? `${course.code} · ${course.name}` : 'Course unavailable'}
        {departmentName && ` · ${departmentName}`}
      </p>
      <p className="resource-card-date">
        Uploaded {new Date(resource.created_at).toLocaleDateString()}
      </p>
      {resource.status === 'rejected' && resource.rejection_reason && (
        <p className="resource-rejection">
          <strong>Reason:</strong> {resource.rejection_reason}
        </p>
      )}
      <ResourceFile client={client} path={resource.file_path} preview={canReview} />
      {canReview && resource.status === 'pending' && (
        <div className="resource-review-actions">
          {rejecting ? (
            <form
              className="resource-reject-form"
              onSubmit={(event) => {
                event.preventDefault()
                onConfirmReject()
              }}
            >
              <label>
                Rejection reason
                <textarea
                  maxLength={1000}
                  onChange={(event) => onRejectReasonChange(event.target.value)}
                  required
                  rows={3}
                  value={rejectionReason}
                />
              </label>
              <div className="resource-inline-actions">
                <button className="button button-secondary" type="submit">Reject request</button>
                <button className="text-button" onClick={onCancelReject} type="button">Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <button className="button button-primary" onClick={onApprove} type="button">
                Approve
              </button>
              <button className="button button-secondary" onClick={onStartReject} type="button">
                Reject
              </button>
            </>
          )}
        </div>
      )}
    </article>
  )
}

export default function Resources({ client, role, user }: ResourcesProps) {
  const isCoordinator = role === 'coordinator'
  const [departments, setDepartments] = useState<Department[]>([])
  const [courses, setCourses] = useState<Course[]>([])
  const [resources, setResources] = useState<Resource[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [view, setView] = useState<ResourceView>('browse')
  const [selectedBatch, setSelectedBatch] = useState<ResourceBatch | null>(null)
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(null)
  const [selectedSemester, setSelectedSemester] = useState<number | null>(null)
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null)
  const [selectedType, setSelectedType] = useState<ResourceType>('syllabus')
  const [search, setSearch] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingResource, setEditingResource] = useState<Resource | null>(null)
  const [draft, setDraft] = useState<ResourceDraft>(emptyDraft)
  const [saving, setSaving] = useState(false)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [departmentResult, courseResult, resourceResult] = await Promise.all([
        client.from('departments').select('*').order('name'),
        client.from('courses').select('*').order('batch').order('semester').order('code'),
        client.from('resources').select('*').order('created_at', { ascending: false }),
      ])
      const errors = [
        departmentResult.error,
        courseResult.error,
        resourceResult.error,
      ].filter((error) => error !== null)
      if (errors.length > 0) {
        setLoadError(errors.map((error) => error.message).join(' · '))
        return
      }

      setDepartments(departmentResult.data ?? [])
      setCourses(courseResult.data ?? [])
      setResources(resourceResult.data ?? [])
    } catch (requestError) {
      setLoadError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not load learning resources.',
      )
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    // Load the catalog and the rows allowed by the current user's RLS policies.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadData()
  }, [loadData])

  const departmentById = useMemo(
    () => new Map(departments.map((department) => [department.id, department])),
    [departments],
  )
  const courseById = useMemo(
    () => new Map(courses.map((course) => [course.id, course])),
    [courses],
  )
  const selectedCourse = selectedCourseId ? courseById.get(selectedCourseId) : undefined
  const selectedDepartment = selectedDepartmentId
    ? departmentById.get(selectedDepartmentId)
    : undefined
  const pendingCount = resources.filter((resource) => resource.status === 'pending').length
  const myResources = resources.filter((resource) => resource.uploaded_by === user.id)
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const searchResults = normalizedSearch
    ? courses.filter((course) => {
        const departmentName = getDepartmentName(course, departments)
        return `${course.code} ${course.name} ${departmentName}`
          .toLocaleLowerCase()
          .includes(normalizedSearch)
      })
    : []

  function openCourse(course: Course) {
    setView('browse')
    setSearch('')
    setSelectedBatch(course.batch)
    setSelectedDepartmentId(course.department_id)
    setSelectedSemester(course.semester)
    setSelectedCourseId(course.id)
    setSelectedType('syllabus')
  }

  function openUpload() {
    setEditingResource(null)
    setDraft({
      ...emptyDraft,
      batch: selectedCourse?.batch ?? selectedBatch ?? '',
      department: getDepartmentName(selectedCourse, departments) || selectedDepartment?.name || '',
      semester: (selectedCourse?.semester ?? selectedSemester)?.toString() ?? '',
      code: selectedCourse?.code ?? '',
      name: selectedCourse?.name ?? '',
    })
    setFormOpen(true)
    setNotice(null)
  }

  function openEdit(resource: Resource) {
    const course = courseById.get(resource.course_id)
    setEditingResource(resource)
    setDraft({
      batch: course?.batch ?? '',
      department: getDepartmentName(course, departments),
      semester: course?.semester.toString() ?? '',
      code: course?.code ?? '',
      name: course?.name ?? '',
      type: resource.type,
      title: resource.title,
      file: null,
    })
    setFormOpen(true)
    setNotice(null)
  }

  function closeForm() {
    setFormOpen(false)
    setEditingResource(null)
    setDraft(emptyDraft)
  }

  function setDraftField(field: ResourceDraftField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  async function getOrCreateDepartment(name: string) {
    const normalizedName = name.trim().toLocaleLowerCase()
    const existing = departments.find(
      (department) => department.name.trim().toLocaleLowerCase() === normalizedName,
    )
    if (existing) return existing

    const { data, error } = await client
      .from('departments')
      .insert({ name: name.trim() })
      .select('*')
      .single()
    if (!error && data) {
      setDepartments((current) => [...current, data].sort((a, b) => a.name.localeCompare(b.name)))
      return data
    }

    const refresh = await client.from('departments').select('*').order('name')
    const racedDepartment = refresh.data?.find(
      (department) => department.name.trim().toLocaleLowerCase() === normalizedName,
    )
    if (!refresh.error && racedDepartment) return racedDepartment
    throw new Error(error?.message ?? refresh.error?.message ?? 'Could not save this department.')
  }

  async function getOrCreateCourse(department: Department) {
    const batch = draft.batch
    if (!batch) throw new Error('Choose a batch.')
    const semester = Number(draft.semester)
    if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
      throw new Error('Choose a semester from S1 to S8.')
    }
    const code = draft.code.trim().toLocaleUpperCase()
    const normalizedCode = code.toLocaleUpperCase()
    const matchesCourse = (course: Course) =>
      course.batch === batch &&
      course.department_id === department.id &&
      course.code.trim().toLocaleUpperCase() === normalizedCode
    const existing = courses.find(matchesCourse)
    if (existing) return existing

    const { data, error } = await client
      .from('courses')
      .insert({
        batch,
        department_id: department.id,
        semester,
        code,
        name: draft.name.trim(),
      })
      .select('*')
      .single()
    if (!error && data) {
      setCourses((current) =>
        [...current, data].sort(
          (a, b) => a.batch.localeCompare(b.batch) || a.semester - b.semester || a.code.localeCompare(b.code),
        ),
      )
      return data
    }

    const refresh = await client.from('courses').select('*')
    const racedCourse = refresh.data?.find(matchesCourse)
    if (!refresh.error && racedCourse) return racedCourse
    throw new Error(error?.message ?? refresh.error?.message ?? 'Could not save this course.')
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setNotice(null)
    let uploadedPath: string | null = null

    try {
      const departmentName = draft.department.trim()
      if (departmentName.length < 2) throw new Error('Enter a department name.')
      if (!draft.code.trim()) throw new Error('Enter a course code.')
      if (!draft.name.trim()) throw new Error('Enter a subject name.')
      if (!editingResource && !draft.file) throw new Error('Choose a PDF to upload.')
      if (draft.file) {
        const fileError = validatePdf(draft.file)
        if (fileError) throw new Error(fileError)
      }

      const department = await getOrCreateDepartment(departmentName)
      const course = await getOrCreateCourse(department)
      let filePath = editingResource?.file_path ?? ''
      if (draft.file) {
        uploadedPath = `${user.id}/${crypto.randomUUID()}-${safeFileName(draft.file)}`
        const { error } = await client.storage.from('resource-files').upload(uploadedPath, draft.file, {
          cacheControl: '3600',
          contentType: 'application/pdf',
          upsert: false,
        })
        if (error) throw new Error(error.message)
        filePath = uploadedPath
      }

      const payload = {
        course_id: course.id,
        type: draft.type,
        title: draft.title.trim(),
        file_path: filePath,
      }
      const result = editingResource
        ? await client
            .from('resources')
            .update(payload)
            .eq('id', editingResource.id)
            .select('id')
            .maybeSingle()
        : await client
            .from('resources')
            .insert({
              ...payload,
              status: isCoordinator ? 'approved' : 'pending',
              uploaded_by: user.id,
              reviewed_by: isCoordinator ? user.id : null,
              reviewed_at: isCoordinator ? new Date().toISOString() : null,
              rejection_reason: null,
            })
            .select('id')
            .maybeSingle()

      if (result.error) throw new Error(result.error.message)
      if (!result.data) {
        throw new Error('The resource was not saved. Confirm your access and try again.')
      }

      const previousPath = editingResource && draft.file ? editingResource.file_path : null
      uploadedPath = null
      closeForm()
      await loadData()
      if (previousPath) {
        const { error } = await client.storage.from('resource-files').remove([previousPath])
        setNotice(
          error
            ? {
                kind: 'error',
                text: `Saved successfully, but the previous PDF could not be removed: ${error.message}`,
              }
            : { kind: 'success', text: 'Resource updated.' },
        )
      } else {
        setNotice({
          kind: 'success',
          text: editingResource
            ? 'Resource updated.'
            : isCoordinator
              ? 'Resource published.'
              : 'Resource submitted for coordinator approval.',
        })
      }
    } catch (requestError) {
      let cleanupMessage = ''
      if (uploadedPath) {
        const { error } = await client.storage.from('resource-files').remove([uploadedPath])
        if (error) cleanupMessage = ` The uploaded PDF could not be cleaned up: ${error.message}`
      }
      setNotice({
        kind: 'error',
        text: `${requestError instanceof Error ? requestError.message : 'Could not save this resource.'}${cleanupMessage}`,
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleReview(resource: Resource, status: Extract<ResourceStatus, 'approved' | 'rejected'>, reason = '') {
    setNotice(null)
    try {
      if (status === 'rejected' && !reason.trim()) {
        throw new Error('Enter a reason before rejecting this request.')
      }

      const { data, error } = await client
        .from('resources')
        .update({
          status,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
          rejection_reason: status === 'rejected' ? reason.trim() : null,
        })
        .eq('id', resource.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) throw new Error('This request was already reviewed or is no longer available.')

      setRejectingId(null)
      setRejectionReason('')
      await loadData()
      setNotice({
        kind: 'success',
        text: status === 'approved' ? 'Resource approved.' : 'Resource rejected.',
      })
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not review this resource.',
      })
    }
  }

  async function handleDelete(resource: Resource) {
    if (!window.confirm('Delete this resource and its PDF? This cannot be undone.')) return
    setNotice(null)
    try {
      const { data, error } = await client
        .from('resources')
        .delete()
        .eq('id', resource.id)
        .select('id')
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) throw new Error('The resource was not deleted. Confirm coordinator access and try again.')

      const { error: storageError } = await client.storage
        .from('resource-files')
        .remove([resource.file_path])
      await loadData()
      setNotice(
        storageError
          ? {
              kind: 'error',
              text: `Resource deleted, but its PDF could not be removed: ${storageError.message}`,
            }
          : { kind: 'success', text: 'Resource and PDF deleted.' },
      )
    } catch (requestError) {
      setNotice({
        kind: 'error',
        text: requestError instanceof Error ? requestError.message : 'Could not delete this resource.',
      })
    }
  }

  function chooseReject(resource: Resource) {
    setRejectingId(resource.id)
    setRejectionReason('')
  }

  function renderResourceCard(resource: Resource) {
    const course = courseById.get(resource.course_id)
    return (
      <ResourceCard
        canManage={isCoordinator}
        canReview={isCoordinator && resource.status === 'pending'}
        client={client}
        course={course}
        departmentName={getDepartmentName(course, departments)}
        key={resource.id}
        onApprove={() => void handleReview(resource, 'approved')}
        onCancelReject={() => {
          setRejectingId(null)
          setRejectionReason('')
        }}
        onConfirmReject={() => void handleReview(resource, 'rejected', rejectionReason)}
        onDelete={() => void handleDelete(resource)}
        onEdit={() => openEdit(resource)}
        onRejectReasonChange={setRejectionReason}
        onStartReject={() => chooseReject(resource)}
        rejecting={rejectingId === resource.id}
        rejectionReason={rejectionReason}
        resource={resource}
      />
    )
  }

  function renderCourseCard(course: Course) {
    const departmentName = getDepartmentName(course, departments)
    const visibleResourceCount = resources.filter(
      (resource) =>
        resource.course_id === course.id &&
        (isCoordinator || resource.status === 'approved'),
    ).length
    return (
      <button
        className="resource-hierarchy-card"
        key={course.id}
        onClick={() => openCourse(course)}
        type="button"
      >
        <span className="resource-hierarchy-icon" aria-hidden="true">▤</span>
        <span className="resource-hierarchy-copy">
          <strong>{course.code}</strong>
          <span>{course.name}</span>
          <small>{departmentName} · {visibleResourceCount} resource{visibleResourceCount === 1 ? '' : 's'}</small>
        </span>
        <span className="resource-hierarchy-arrow" aria-hidden="true">→</span>
      </button>
    )
  }

  const courseResources = selectedCourse
    ? resources.filter(
        (resource) =>
          resource.course_id === selectedCourse.id &&
          resource.type === selectedType &&
          (isCoordinator || resource.status === 'approved'),
      )
    : []
  const myUploads = myResources.slice().sort(
    (first, second) => second.created_at.localeCompare(first.created_at),
  )
  const pendingRequests = resources.filter((resource) => resource.status === 'pending')
  const batchDepartments = departments.filter((department) =>
    courses.some(
      (course) => course.batch === selectedBatch && course.department_id === department.id,
    ),
  )
  const departmentCourses = courses.filter(
    (course) => course.batch === selectedBatch && course.department_id === selectedDepartmentId,
  )
  const semesterCourses = departmentCourses.filter((course) => course.semester === selectedSemester)

  return (
    <section className="resources-module">
      <div className="panel-heading resources-heading">
        <div>
          <p className="eyebrow">KTU learning library</p>
          <h2>Resources</h2>
        </div>
        <button className="button button-primary" onClick={openUpload} type="button">
          Upload resource
        </button>
      </div>

      {notice && (
        <p className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}
      {loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button className="text-button" onClick={() => void loadData()} type="button">
            Try again
          </button>
        </div>
      )}

      <div className="resource-toolbar">
        <label className="resource-search">
          <span className="resource-search-icon" aria-hidden="true">⌕</span>
          <span className="resource-sr-only">Search courses by code or name</span>
          <input
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search course code or name"
            type="search"
            value={search}
          />
        </label>
        <div aria-label="Resource sections" className="resource-view-tabs" role="tablist">
          <button
            aria-selected={view === 'browse'}
            className={view === 'browse' ? 'resource-view-active' : ''}
            onClick={() => setView('browse')}
            role="tab"
            type="button"
          >
            Browse
          </button>
          <button
            aria-selected={view === 'my-uploads'}
            className={view === 'my-uploads' ? 'resource-view-active' : ''}
            onClick={() => setView('my-uploads')}
            role="tab"
            type="button"
          >
            My uploads
          </button>
          {isCoordinator && (
            <button
              aria-selected={view === 'pending'}
              className={view === 'pending' ? 'resource-view-active' : ''}
              onClick={() => setView('pending')}
              role="tab"
              type="button"
            >
              Pending requests <span className="resource-count">{pendingCount}</span>
            </button>
          )}
        </div>
      </div>

      {formOpen && (
        <form className="panel resource-form" onSubmit={(event) => void handleSave(event)}>
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{isCoordinator ? 'Coordinator upload' : 'Community contribution'}</p>
              <h3>{editingResource ? 'Edit resource' : 'Upload a resource'}</h3>
            </div>
            <button className="text-button" onClick={closeForm} type="button">Cancel</button>
          </div>
          {!isCoordinator && !editingResource && (
            <p className="resource-form-note">
              Student uploads are sent to a coordinator for approval before appearing in the library.
            </p>
          )}
          <div className="form-grid">
            <label>
              Batch
              <select
                onChange={(event) => setDraftField('batch', event.target.value)}
                required
                value={draft.batch}
              >
                <option value="">Choose batch</option>
                {batches.map((batch) => <option key={batch} value={batch}>{batch}</option>)}
              </select>
            </label>
            <label>
              Department
              <input
                maxLength={120}
                minLength={2}
                onChange={(event) => setDraftField('department', event.target.value)}
                placeholder="For example, Computer Science"
                required
                value={draft.department}
              />
            </label>
            <label>
              Semester
              <select
                onChange={(event) => setDraftField('semester', event.target.value)}
                required
                value={draft.semester}
              >
                <option value="">Choose semester</option>
                {semesters.map((semester) => (
                  <option key={semester} value={semester}>S{semester}</option>
                ))}
              </select>
            </label>
            <label>
              Course code
              <input
                maxLength={30}
                onChange={(event) => setDraftField('code', event.target.value)}
                required
                value={draft.code}
              />
            </label>
            <label className="field-full">
              Subject name
              <input
                maxLength={150}
                onChange={(event) => setDraftField('name', event.target.value)}
                required
                value={draft.name}
              />
            </label>
            <label>
              Resource type
              <select
                onChange={(event) => setDraftField('type', event.target.value)}
                required
                value={draft.type}
              >
                {resourceTypes.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input
                maxLength={200}
                onChange={(event) => setDraftField('title', event.target.value)}
                required
                value={draft.title}
              />
            </label>
            <label className="field-full">
              PDF file
              <input
                accept="application/pdf,.pdf"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0] ?? null
                  const error = file ? validatePdf(file) : null
                  if (error) {
                    event.currentTarget.value = ''
                    setDraft((current) => ({ ...current, file: null }))
                    setNotice({ kind: 'error', text: error })
                    return
                  }
                  setDraft((current) => ({ ...current, file }))
                  setNotice(null)
                }}
                required={!editingResource}
                type="file"
              />
              <span className="field-hint">
                PDF only, maximum 10 MB.
                {draft.file ? ` Selected: ${draft.file.name}` : editingResource ? ' Leave empty to keep the current file.' : ''}
              </span>
            </label>
          </div>
          <div className="form-actions">
            <button className="button button-primary" disabled={saving} type="submit">
              {saving ? 'Saving…' : editingResource ? 'Save changes' : isCoordinator ? 'Publish resource' : 'Submit for approval'}
            </button>
            <button className="button button-secondary" disabled={saving} onClick={closeForm} type="button">
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="empty-state">Loading resources…</p>
      ) : loadError ? null : view === 'my-uploads' ? (
        <section className="resource-section">
          <div className="resource-section-heading">
            <div>
              <p className="eyebrow">Your contributions</p>
              <h3>My uploads</h3>
            </div>
          </div>
          {myUploads.length === 0 ? (
            <div className="panel empty-panel">
              <span className="empty-icon" aria-hidden="true">＋</span>
              <h3>No uploads yet</h3>
              <p>Your uploaded resources and their review status will appear here.</p>
              <button className="button button-primary" onClick={openUpload} type="button">
                Upload a resource
              </button>
            </div>
          ) : (
            <div className="resource-list">{myUploads.map(renderResourceCard)}</div>
          )}
        </section>
      ) : view === 'pending' && isCoordinator ? (
        <section className="resource-section">
          <div className="resource-section-heading">
            <div>
              <p className="eyebrow">Coordinator review</p>
              <h3>Pending requests <span className="resource-count">{pendingCount}</span></h3>
            </div>
          </div>
          {pendingRequests.length === 0 ? (
            <div className="panel empty-panel">
              <span className="empty-icon" aria-hidden="true">✓</span>
              <h3>No pending requests</h3>
              <p>New student submissions will be listed here for review.</p>
            </div>
          ) : (
            <div className="resource-list">{pendingRequests.map(renderResourceCard)}</div>
          )}
        </section>
      ) : (
        <section className="resource-section">
          <nav aria-label="Resource location" className="resource-breadcrumbs">
            <button
              aria-current={!selectedBatch ? 'page' : undefined}
              onClick={() => {
                setSelectedBatch(null)
                setSelectedDepartmentId(null)
                setSelectedSemester(null)
                setSelectedCourseId(null)
              }}
              type="button"
            >
              Resources
            </button>
            {selectedBatch && (
              <>
                <span aria-hidden="true">/</span>
                <button
                  aria-current={!selectedDepartmentId ? 'page' : undefined}
                  onClick={() => {
                    setSelectedDepartmentId(null)
                    setSelectedSemester(null)
                    setSelectedCourseId(null)
                  }}
                  type="button"
                >
                  Batch {selectedBatch}
                </button>
              </>
            )}
            {selectedDepartment && (
              <>
                <span aria-hidden="true">/</span>
                <button
                  aria-current={selectedSemester === null ? 'page' : undefined}
                  onClick={() => {
                    setSelectedSemester(null)
                    setSelectedCourseId(null)
                  }}
                  type="button"
                >
                  {selectedDepartment.name}
                </button>
              </>
            )}
            {selectedSemester && (
              <>
                <span aria-hidden="true">/</span>
                <button
                  aria-current={!selectedCourse ? 'page' : undefined}
                  onClick={() => setSelectedCourseId(null)}
                  type="button"
                >
                  S{selectedSemester}
                </button>
              </>
            )}
            {selectedCourse && (
              <>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{selectedCourse.code}</span>
              </>
            )}
          </nav>

          {normalizedSearch ? (
            <div className="resource-browser-content">
              <div className="resource-section-heading">
                <div>
                  <p className="eyebrow">Course search</p>
                  <h3>Results for “{search.trim()}”</h3>
                </div>
              </div>
              {searchResults.length === 0 ? (
                <div className="panel empty-panel">
                  <h3>No matching courses</h3>
                  <p>Try a course code or a different part of the subject name.</p>
                </div>
              ) : (
                <div className="resource-hierarchy-grid">{searchResults.map(renderCourseCard)}</div>
              )}
            </div>
          ) : selectedCourse ? (
            <div className="resource-browser-content">
              <div className="resource-course-title">
                <div>
                  <p className="eyebrow">Batch {selectedCourse.batch} · S{selectedCourse.semester}</p>
                  <h3>{selectedCourse.code} · {selectedCourse.name}</h3>
                  <p>{selectedDepartment?.name}</p>
                </div>
              </div>
              <div aria-label="Resource type" className="resource-type-tabs" role="tablist">
                {resourceTypes.map((type) => (
                  <button
                    aria-selected={selectedType === type.value}
                    className={selectedType === type.value ? 'resource-type-active' : ''}
                    key={type.value}
                    onClick={() => setSelectedType(type.value)}
                    role="tab"
                    type="button"
                  >
                    {type.label}
                  </button>
                ))}
              </div>
              {courseResources.length === 0 ? (
                <div className="panel empty-panel">
                  <h3>No {resourceTypes.find((type) => type.value === selectedType)?.label.toLowerCase()} yet</h3>
                  <p>
                    {isCoordinator
                      ? 'Publish the first PDF for this course.'
                      : 'There are no approved resources in this section yet. You can submit one for review.'}
                  </p>
                  <button className="button button-primary" onClick={openUpload} type="button">
                    Upload a resource
                  </button>
                </div>
              ) : (
                <div className="resource-list">{courseResources.map(renderResourceCard)}</div>
              )}
            </div>
          ) : selectedSemester ? (
            <div className="resource-browser-content">
              <div className="resource-section-heading">
                <div>
                  <p className="eyebrow">Batch {selectedBatch} · {selectedDepartment?.name}</p>
                  <h3>Semester {selectedSemester}</h3>
                </div>
              </div>
              {semesterCourses.length === 0 ? (
                <div className="panel empty-panel">
                  <h3>No courses in this semester yet</h3>
                  <p>Add a resource and its course will be added to the catalog.</p>
                  <button className="button button-primary" onClick={openUpload} type="button">
                    Upload a resource
                  </button>
                </div>
              ) : (
                <div className="resource-hierarchy-grid">{semesterCourses.map(renderCourseCard)}</div>
              )}
            </div>
          ) : selectedDepartment ? (
            <div className="resource-browser-content">
              <div className="resource-section-heading">
                <div>
                  <p className="eyebrow">Batch {selectedBatch}</p>
                  <h3>{selectedDepartment.name}</h3>
                </div>
              </div>
              <div className="resource-hierarchy-grid resource-semester-grid">
                {semesters.map((semester) => {
                  const count = departmentCourses.filter((course) => course.semester === semester).length
                  return (
                    <button
                      className="resource-hierarchy-card resource-semester-card"
                      key={semester}
                      onClick={() => setSelectedSemester(semester)}
                      type="button"
                    >
                      <span className="resource-semester-label">S{semester}</span>
                      <span className="resource-hierarchy-copy">
                        <strong>Semester {semester}</strong>
                        <small>{count} course{count === 1 ? '' : 's'}</small>
                      </span>
                      <span className="resource-hierarchy-arrow" aria-hidden="true">→</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : selectedBatch ? (
            <div className="resource-browser-content">
              <div className="resource-section-heading">
                <div>
                  <p className="eyebrow">Learning catalog</p>
                  <h3>Batch {selectedBatch}</h3>
                </div>
              </div>
              {batchDepartments.length === 0 ? (
                <div className="panel empty-panel">
                  <h3>No departments or courses yet</h3>
                  <p>Upload a resource to add the first department and course to this batch.</p>
                  <button className="button button-primary" onClick={openUpload} type="button">
                    Upload a resource
                  </button>
                </div>
              ) : (
                <div className="resource-hierarchy-grid">
                  {batchDepartments.map((department) => {
                    const count = courses.filter(
                      (course) =>
                        course.batch === selectedBatch && course.department_id === department.id,
                    ).length
                    return (
                      <button
                        className="resource-hierarchy-card"
                        key={department.id}
                        onClick={() => setSelectedDepartmentId(department.id)}
                        type="button"
                      >
                        <span className="resource-hierarchy-icon" aria-hidden="true">⌂</span>
                        <span className="resource-hierarchy-copy">
                          <strong>{department.name}</strong>
                          <small>{count} course{count === 1 ? '' : 's'}</small>
                        </span>
                        <span className="resource-hierarchy-arrow" aria-hidden="true">→</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="resource-browser-content">
              <div className="resource-section-heading">
                <div>
                  <p className="eyebrow">Choose your curriculum</p>
                  <h3>Select a batch</h3>
                </div>
              </div>
              <div className="resource-hierarchy-grid resource-batch-grid">
                {batches.map((batch) => {
                  const count = courses.filter((course) => course.batch === batch).length
                  return (
                    <button
                      className="resource-hierarchy-card resource-batch-card"
                      key={batch}
                      onClick={() => setSelectedBatch(batch)}
                      type="button"
                    >
                      <span className="resource-batch-label">{batch}</span>
                      <span className="resource-hierarchy-copy">
                        <strong>Batch {batch}</strong>
                        <small>{count} course{count === 1 ? '' : 's'} in the library</small>
                      </span>
                      <span className="resource-hierarchy-arrow" aria-hidden="true">→</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}
    </section>
  )
}
