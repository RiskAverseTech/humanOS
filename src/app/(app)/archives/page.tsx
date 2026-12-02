import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ArchiveImportPanel } from './archive-import-panel'
import { ArchiveSourceControls } from './archive-source-controls'
import { resolveSourceAccent, sourceInitials } from './source-branding'
import styles from './archives.module.css'

export default async function ArchivesPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profile?.role !== 'admin') redirect('/dashboard')

  const [{ data: sources }, { data: jobs }, { data: channels }] = await Promise.all([
    supabase
      .from('archive_sources')
      .select('id, provider, source_name, imported_at, metadata')
      .order('imported_at', { ascending: false })
      .limit(20),
    supabase
      .from('archive_import_jobs')
      .select('id, provider, source_name, status, dry_run, created_at, finished_at, error_text, source_id')
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('archive_channels')
      .select('id, source_id, name, message_count, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
  ])

  const channelsBySource = new Map<string, Array<{ id: string; name: string; message_count: number }>>()
  for (const channel of channels ?? []) {
    const row = { id: channel.id, name: channel.name, message_count: channel.message_count ?? 0 }
    const list = channelsBySource.get(channel.source_id) ?? []
    list.push(row)
    channelsBySource.set(channel.source_id, list)
  }
  const sourceNameById = new Map((sources ?? []).map((source) => [source.id, source.source_name]))

  return (
    <div className={styles.container}>
      <div className={styles.pageHeader}>
        <h1 className={styles.title}>Archives</h1>
        <p className={styles.subtitle}>
          Admin-only historical archive viewer. Read-only by design.
        </p>
      </div>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Imported Channels</h2>
        {(channels ?? []).length === 0 ? (
          <p className={styles.empty}>No imported channels yet.</p>
        ) : (
          <div className={styles.channelGrid}>
            {(channels ?? []).slice(0, 30).map((channel) => (
              <Link key={channel.id} href={`/archives/${channel.id}`} className={styles.channelCard}>
                <div className={styles.channelCardTitle}>#{channel.name}</div>
                <div className={styles.channelCardMeta}>
                  {channel.message_count ?? 0} messages • {sourceNameById.get(channel.source_id) || 'Unknown source'}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <ArchiveImportPanel />

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Imported Sources</h2>
        {(sources ?? []).length === 0 ? (
          <p className={styles.empty}>No imported sources yet.</p>
        ) : (
          <div className={styles.list}>
            {(sources ?? []).map((source) => (
              <div key={source.id} className={`${styles.item} ${styles.sourceItem}`}>
                <div
                  className={styles.sourceTile}
                  style={{ backgroundColor: resolveSourceAccent(source.metadata, source.source_name).color }}
                  aria-hidden="true"
                >
                  {sourceInitials(source.source_name)}
                </div>
                <div className={styles.sourceBody}>
                  <div className={styles.itemTitle}>{source.source_name}</div>
                  <div className={styles.itemMeta}>
                    {source.provider} • {new Date(source.imported_at).toLocaleString('en-US')}
                  </div>
                  <div className={styles.channels}>
                    {(channelsBySource.get(source.id) ?? []).slice(0, 8).map((channel) => (
                      <Link key={channel.id} href={`/archives/${channel.id}`} className={styles.channelLink}>
                        #{channel.name} ({channel.message_count})
                      </Link>
                    ))}
                  </div>
                </div>
                <ArchiveSourceControls
                  sourceId={source.id}
                  sourceName={source.source_name}
                  accentColor={resolveSourceAccent(source.metadata, source.source_name).color}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Recent Import Jobs</h2>
        {(jobs ?? []).length === 0 ? (
          <p className={styles.empty}>No jobs yet.</p>
        ) : (
          <div className={styles.list}>
            {(jobs ?? []).map((job) => (
              <div key={job.id} className={styles.item}>
                <div className={styles.itemTitle}>{job.source_name}</div>
                <div className={styles.itemMeta}>
                  {job.provider} • {job.dry_run ? 'Dry run' : 'Import'} • {job.status}
                  {' • '}
                  {new Date(job.created_at).toLocaleString('en-US')}
                </div>
                {job.error_text && <div className={styles.errorText}>{job.error_text}</div>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
