export type AppRole = 'student' | 'coordinator'

type Table<Row, Insert, Update> = {
  Row: Row
  Insert: Insert
  Update: Update
  Relationships: []
}

export type Profile = {
  id: string
  full_name: string
  department: string | null
  semester: number | null
  bio: string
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

export type Announcement = {
  id: string
  title: string
  body: string
  poster_path: string | null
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

export type ResourceBatch = '2019' | '2024'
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
  batch: ResourceBatch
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
  uploaded_by: string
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
          Partial<Pick<Profile, 'department' | 'semester' | 'bio'>>,
        Partial<Pick<Profile, 'full_name' | 'department' | 'semester' | 'bio'>>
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
        Omit<Announcement, 'id' | 'published_at' | 'created_at' | 'updated_at'> &
          Partial<Pick<Announcement, 'id' | 'published_at' | 'created_at' | 'updated_at'>>,
        Partial<Omit<Announcement, 'id' | 'created_at' | 'updated_at'>>
      >
      events: Table<
        CampusEvent,
        Omit<CampusEvent, 'id' | 'created_at' | 'updated_at'> &
          Partial<Pick<CampusEvent, 'id' | 'created_at' | 'updated_at'>>,
        Partial<Omit<CampusEvent, 'id' | 'created_at' | 'updated_at'>>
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
        Omit<Resource, 'id' | 'created_at' | 'updated_at'> &
          Partial<Pick<Resource, 'id' | 'created_at' | 'updated_at'>>,
        Partial<Omit<Resource, 'id' | 'created_at' | 'updated_at'>>
      >
    }
    Views: Record<string, never>
    Functions: {
      has_role: {
        Args: { required_role: AppRole }
        Returns: boolean
      }
    }
    Enums: {
      app_role: AppRole
    }
    CompositeTypes: Record<string, never>
  }
}
