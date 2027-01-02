export type AppRole =
  | 'student'
  | 'coordinator'
  | 'student_coordinator'
  | 'main_coordinator'
  | 'teacher'

type Table<Row, Insert, Update> = {
  Row: Row
  Insert: Insert
  Update: Update
  Relationships: []
}

export type Profile = {
  id: string
  full_name: string
  admission_number: string | null
  department: string | null
  semester: number | null
  admission_year: number | null
  skills: string[]
  interests: string[]
  github_url: string | null
  linkedin_url: string | null
  title: string | null
  bio: string
  profile_completed: boolean
  onboarding_dismissed_at: string | null
  is_suspended: boolean
  created_at: string
  updated_at: string
}

export type SyllabusEntry = {
  id: string
  semester: number
  subject_code: string
  subject_name: string
  title: string
  content: string
  pdf_path: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export const ANNOUNCEMENT_EVENT_TYPES = [
  'Workshop',
  'Hackathon',
  'Webinars',
  'Techfest events',
  'Sports',
  'Arts',
  'Others',
  'Talks',
  'College events',
] as const

export type AnnouncementEventType = (typeof ANNOUNCEMENT_EVENT_TYPES)[number]
export type AnnouncementStatus = 'pending' | 'approved' | 'rejected'

export type Announcement = {
  id: string
  title: string
  body: string
  poster_path: string | null
  event_at: string
  closing_at: string | null
  conducted_by: string
  registration_url: string | null
  chief_guest: string | null
  instructions: string | null
  venue: string | null
  event_type: AnnouncementEventType
  status: AnnouncementStatus
  submitted_by_name: string
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string
  published_at: string
  created_by: string
  created_at: string
  updated_at: string
}

export type CampusEvent = {
  id: string
  title: string
  details: string
  starts_at: string
  ends_at: string | null
  location: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export type BehaviorReport = {
  id: string
  submitted_by: string | null
  description: string
  evidence_path: string | null
  status: 'new' | 'reviewing' | 'resolved' | 'dismissed'
  resolution_notes: string
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
}

export type AdminAccount = {
  user_id: string
  email: string
  full_name: string
  department: string | null
  admission_year: number | null
  semester: number | null
  role: AppRole
  is_suspended: boolean
}

export type TeacherDirectoryEntry = {
  teacher_id: string
  full_name: string
  department: string | null
  title: string | null
  bio: string
  github_url: string | null
  linkedin_url: string | null
}

export type ResourceType = 'syllabus' | 'notes' | 'pyq'
export type ResourceStatus = 'pending' | 'approved' | 'rejected'

export type Department = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

export type Course = {
  id: string
  batch: string
  department_id: string
  semester: number
  code: string
  name: string
  created_at: string
  updated_at: string
}

export type Resource = {
  id: string
  course_id: string
  type: ResourceType
  title: string
  file_path: string
  status: ResourceStatus
  uploaded_by: string | null
  uploaded_by_name: string
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  created_at: string
  updated_at: string
}

export type Database = {
  public: {
    Tables: {
      profiles: Table<
        Profile,
        Pick<Profile, 'id' | 'full_name'> &
          Partial<Pick<Profile, 'department' | 'semester' | 'admission_year' | 'skills' | 'interests' | 'github_url' | 'linkedin_url' | 'title' | 'bio' | 'profile_completed' | 'onboarding_dismissed_at'>>,
          Partial<Pick<Profile, 'full_name' | 'department' | 'admission_year' | 'skills' | 'interests' | 'github_url' | 'linkedin_url' | 'title' | 'bio' | 'profile_completed' | 'onboarding_dismissed_at'>>
      >
      user_roles: Table<
        { user_id: string; role: AppRole; created_at: string },
        { user_id: string; role?: AppRole },
        never
      >
      syllabus_entries: Table<
        SyllabusEntry,
        Omit<SyllabusEntry, 'id' | 'created_at' | 'updated_at'> &
          Partial<Pick<SyllabusEntry, 'id' | 'created_at' | 'updated_at'>>,
        Partial<Omit<SyllabusEntry, 'id' | 'created_at' | 'updated_at'>>
      >
      announcements: Table<
        Announcement,
        Omit<
          Announcement,
          | 'id'
          | 'published_at'
          | 'created_at'
          | 'updated_at'
          | 'submitted_by_name'
          | 'reviewed_by'
          | 'reviewed_at'
          | 'rejection_reason'
        > &
          Partial<
            Pick<
              Announcement,
              | 'id'
              | 'published_at'
              | 'created_at'
              | 'updated_at'
              | 'status'
              | 'submitted_by_name'
              | 'reviewed_by'
              | 'reviewed_at'
              | 'rejection_reason'
            >
          >,
        Partial<Omit<Announcement, 'id' | 'created_at' | 'updated_at'>>
      >
      events: Table<
        CampusEvent,
        Omit<CampusEvent, 'id' | 'created_at' | 'updated_at'> &
          Partial<Pick<CampusEvent, 'id' | 'created_at' | 'updated_at'>>,
        Partial<Omit<CampusEvent, 'id' | 'created_at' | 'updated_at'>>
      >
      semester_update_audit: Table<
        {
          id: string
          department: string | null
          admission_year: number | null
          changed_by: string | null
          excluded_student_ids: string[]
          changes: unknown
          reason: string
          created_at: string
        },
        never,
        never
      >
      behavior_reports: Table<
        BehaviorReport,
        Pick<BehaviorReport, 'submitted_by' | 'description' | 'evidence_path'>,
        Partial<Pick<BehaviorReport, 'status' | 'resolution_notes' | 'reviewed_by' | 'reviewed_at'>>
      >
      account_action_audit: Table<
        {
          id: string
          target_user_id: string
          target_email: string
          action: string
          performed_by: string | null
          details: unknown
          created_at: string
        },
        never,
        never
      >
      departments: Table<
        Department,
        Pick<Department, 'name'> & Partial<Pick<Department, 'id' | 'created_at' | 'updated_at'>>,
        never
      >
      courses: Table<
        Course,
        Omit<Course, 'id' | 'created_at' | 'updated_at'> &
          Partial<Pick<Course, 'id' | 'created_at' | 'updated_at'>>,
        never
      >
      resources: Table<
        Resource,
        Omit<
          Resource,
          'id' | 'created_at' | 'updated_at' | 'uploaded_by' | 'uploaded_by_name'
        > &
          Partial<
            Pick<
              Resource,
              'id' | 'created_at' | 'updated_at' | 'uploaded_by' | 'uploaded_by_name'
            >
          >,
        Partial<Omit<Resource, 'id' | 'created_at' | 'updated_at'>>
      >
    }
    Views: Record<string, never>
    Functions: {
      has_role: {
        Args: { required_role: AppRole }
        Returns: boolean
      }
      has_any_role: {
        Args: { required_roles: AppRole[] }
        Returns: boolean
      }
      is_active_user: {
        Args: Record<string, never>
        Returns: boolean
      }
      list_student_cohorts: {
        Args: Record<string, never>
        Returns: { department: string; admission_year: number; student_count: number }[]
      }
      preview_cohort_semester_update: {
        Args: { p_department: string; p_admission_year: number }
        Returns: {
          student_id: string
          full_name: string
          current_semester: number
          next_semester: number
        }[]
      }
      apply_cohort_semester_update: {
        Args: {
          p_department: string
          p_admission_year: number
          p_excluded_student_ids?: string[]
        }
        Returns: string
      }
      list_cohort_students: {
        Args: { p_department: string; p_admission_year: number }
        Returns: {
          student_id: string
          full_name: string
          current_semester: number | null
        }[]
      }
      set_individual_student_semester: {
        Args: { p_student_id: string; p_new_semester: number; p_reason: string }
        Returns: string
      }
      list_admin_accounts: {
        Args: Record<string, never>
        Returns: AdminAccount[]
      }
      set_account_suspension: {
        Args: { p_target_user_id: string; p_suspend: boolean }
        Returns: undefined
      }
      list_teacher_directory: {
        Args: Record<string, never>
        Returns: TeacherDirectoryEntry[]
      }
    }
    Enums: {
      app_role: AppRole
    }
    CompositeTypes: Record<string, never>
  }
}
