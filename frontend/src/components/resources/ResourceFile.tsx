import { useEffect, useState } from 'react'
import type { AppSupabaseClient } from '../../lib/supabase'

type ResourceFileProps = {
  client: AppSupabaseClient
  path: string
  preview?: boolean
}

const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'webp'])

function getRawFileName(path: string) {
  return path.split('/').pop() || 'resource'
}

function getDisplayFileName(path: string) {
  return getRawFileName(path).replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '')
}

function getFileExtension(path: string) {
  const parts = getRawFileName(path).split('.')
  return parts.length > 1 ? parts.pop()!.toLowerCase() : ''
}

export default function ResourceFile({ client, path, preview = false }: ResourceFileProps) {
  const [signedLinks, setSignedLinks] = useState({
    path: '',
    previewUrl: '',
    downloadUrl: '',
    error: '',
  })

  const displayName = getDisplayFileName(path)
  const extension = getFileExtension(path)
  const isPdf = extension === 'pdf'
  const isImage = imageExtensions.has(extension)

  useEffect(() => {
    let active = true

    async function loadLinks() {
      try {
        const bucket = client.storage.from('resource-files')
        const [previewResult, downloadResult] = await Promise.all([
          bucket.createSignedUrl(path, 60 * 60),
          bucket.createSignedUrl(path, 60 * 60, { download: getDisplayFileName(path) }),
        ])

        if (!active) return
        const error = previewResult.error ?? downloadResult.error
        if (error) {
          setSignedLinks({ path, previewUrl: '', downloadUrl: '', error: error.message })
          return
        }

        if (!previewResult.data?.signedUrl || !downloadResult.data?.signedUrl) {
          setSignedLinks({
            path,
            previewUrl: '',
            downloadUrl: '',
            error: 'Storage did not return signed links for this document.',
          })
          return
        }

        setSignedLinks({
          path,
          previewUrl: previewResult.data.signedUrl,
          downloadUrl: downloadResult.data.signedUrl,
          error: '',
        })
      } catch (requestError) {
        if (!active) return
        setSignedLinks({
          path,
          previewUrl: '',
          downloadUrl: '',
          error:
            requestError instanceof Error
              ? requestError.message
              : 'Could not load this document.',
        })
      }
    }

    void loadLinks()
    return () => {
      active = false
    }
  }, [client, path])

  const currentLinks = signedLinks.path === path ? signedLinks : null
  if (!currentLinks || (!currentLinks.previewUrl && !currentLinks.error)) {
    return <p className="resource-file-state">Preparing secure file links…</p>
  }
  if (currentLinks.error) {
    return <p className="resource-file-error" role="alert">File unavailable: {currentLinks.error}</p>
  }

  return (
    <div className="resource-file">
      {preview && isPdf && (
        <iframe
          className="resource-pdf-preview"
          src={currentLinks.previewUrl}
          title="Pending resource PDF preview"
        />
      )}
      {preview && isImage && (
        <img
          alt={displayName}
          className="resource-image-preview"
          src={currentLinks.previewUrl}
        />
      )}
      <div className="resource-file-links">
        <span className="resource-file-badge">
          {extension ? extension.toUpperCase() : 'FILE'} · {displayName}
        </span>
        <a href={currentLinks.previewUrl} rel="noreferrer" target="_blank">
          Open file <span aria-hidden="true">↗</span>
        </a>
        <a href={currentLinks.downloadUrl}>
          Download <span aria-hidden="true">↓</span>
        </a>
      </div>
    </div>
  )
}
