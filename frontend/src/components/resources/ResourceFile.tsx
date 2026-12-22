import { useEffect, useState } from 'react'
import type { AppSupabaseClient } from '../../lib/supabase'

type ResourceFileProps = {
  client: AppSupabaseClient
  path: string
  preview?: boolean
}

function getFileName(path: string) {
  return path.split('/').pop() || 'resource.pdf'
}

export default function ResourceFile({ client, path, preview = false }: ResourceFileProps) {
  const [signedLinks, setSignedLinks] = useState({
    path: '',
    previewUrl: '',
    downloadUrl: '',
    error: '',
  })

  useEffect(() => {
    let active = true

    async function loadLinks() {
      try {
        const bucket = client.storage.from('resource-files')
        const [previewResult, downloadResult] = await Promise.all([
          bucket.createSignedUrl(path, 60 * 60),
          bucket.createSignedUrl(path, 60 * 60, { download: getFileName(path) }),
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
            error: 'Storage did not return signed links for this PDF.',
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
              : 'Could not load this PDF.',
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
    return <p className="resource-file-state">Preparing secure PDF links…</p>
  }
  if (currentLinks.error) {
    return <p className="resource-file-error" role="alert">PDF unavailable: {currentLinks.error}</p>
  }

  return (
    <div className="resource-file">
      {preview && (
        <iframe
          className="resource-pdf-preview"
          src={currentLinks.previewUrl}
          title="Pending resource PDF preview"
        />
      )}
      <div className="resource-file-links">
        <a href={currentLinks.previewUrl} rel="noreferrer" target="_blank">
          View PDF <span aria-hidden="true">↗</span>
        </a>
        <a href={currentLinks.downloadUrl}>
          Download PDF <span aria-hidden="true">↓</span>
        </a>
      </div>
    </div>
  )
}
