import { useEffect, useState } from 'react'
import type { AppSupabaseClient } from './supabase'

export const attachmentsBucket = 'student-partner-attachments'
export const maxPdfSize = 10 * 1024 * 1024
export const maxPosterSize = 5 * 1024 * 1024

export type AttachmentKind = 'pdf' | 'poster' | 'evidence'

export function validateAttachment(file: File, kind: AttachmentKind): string | null {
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
  if (file.size > maxPosterSize) {
    return kind === 'poster'
      ? 'Poster images must be 5 MB or smaller.'
      : 'Evidence images must be 5 MB or smaller.'
  }
  return null
}

function attachmentPath(
  folder: 'syllabus' | 'announcements' | 'reports',
  userId: string,
  file: File,
) {
  const safeName =
    file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'attachment'
  return `${folder}/${userId}/${crypto.randomUUID()}-${safeName}`
}

export async function uploadAttachment(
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

export async function removeAttachments(client: AppSupabaseClient, paths: string[]) {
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

export function useSignedAttachmentUrl(client: AppSupabaseClient, path: string | null) {
  const [signed, setSigned] = useState({ path: '', url: '', error: '' })

  useEffect(() => {
    if (!path) return
    let active = true

    async function load() {
      try {
        const { data, error: signedUrlError } = await client.storage
          .from(attachmentsBucket)
          .createSignedUrl(path as string, 60 * 60)
        if (!active) return
        if (signedUrlError) {
          setSigned({ path: path as string, url: '', error: signedUrlError.message })
        } else if (data?.signedUrl) {
          setSigned({ path: path as string, url: data.signedUrl, error: '' })
        } else {
          setSigned({
            path: path as string,
            url: '',
            error: 'Storage did not return a signed link.',
          })
        }
      } catch (requestError) {
        if (!active) return
        setSigned({
          path: path as string,
          url: '',
          error:
            requestError instanceof Error
              ? requestError.message
              : 'Could not load this attachment.',
        })
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [client, path])

  if (!path) return { url: '', error: '', loading: false }
  const settled = signed.path === path
  return {
    url: settled ? signed.url : '',
    error: settled ? signed.error : '',
    loading: !settled,
  }
}
