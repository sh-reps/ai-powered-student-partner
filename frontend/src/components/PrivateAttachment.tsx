import { useSignedAttachmentUrl, type AttachmentKind } from '../lib/attachments'
import type { AppSupabaseClient } from '../lib/supabase'

type PrivateAttachmentProps = {
  client: AppSupabaseClient
  path: string
  kind: AttachmentKind
}

export function PrivateAttachment({ client, path, kind }: PrivateAttachmentProps) {
  const { url, error } = useSignedAttachmentUrl(client, path)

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
