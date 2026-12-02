#!/usr/bin/env tsx
import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../src/lib/supabase/types'

async function main() {
  const sourceId = process.argv[2]
  if (!sourceId) {
    throw new Error('Usage: npx tsx scripts/archive-export.ts <archiveSourceId>')
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRole) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')

  const admin = createClient<Database>(url, serviceRole)
  const [{ data: source }, { data: channels }, { data: messages }, { data: attachments }] = await Promise.all([
    admin.from('archive_sources').select('*').eq('id', sourceId).single(),
    admin.from('archive_channels').select('*').eq('source_id', sourceId).order('position', { ascending: true }),
    admin.from('archive_messages').select('*').eq('source_id', sourceId).order('message_created_at', { ascending: true }),
    admin.from('archive_attachments').select('*').eq('source_id', sourceId),
  ])

   
  console.log(JSON.stringify({ source, channels, messages, attachments }, null, 2))
}

main().catch((error) => {
   
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
