#!/usr/bin/env tsx
import 'dotenv/config'
import { readFileSync } from 'fs'
import { createClient } from '@supabase/supabase-js'
import { runArchiveImport } from '../src/modules/archives/importer'
import type { Database } from '../src/lib/supabase/types'

async function main() {
  const jsonPath = process.argv[2]
  const sourceName = process.argv[3] || 'Discord Archive Import'
  const mode = process.argv[4] || 'dry'
  if (!jsonPath) {
    throw new Error('Usage: npx tsx scripts/archive-import.ts <export.json> [sourceName] [dry|import]')
  }
  const payload = readFileSync(jsonPath, 'utf8')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY
  const adminUserId = process.env.ARCHIVE_IMPORT_ADMIN_USER_ID
  if (!url || !serviceRole || !adminUserId) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or ARCHIVE_IMPORT_ADMIN_USER_ID')
  }
  const admin = createClient<Database>(url, serviceRole)
  const result = await runArchiveImport(admin, adminUserId, {
    provider: 'discord_chat_exporter',
    sourceName,
    jsonPayload: payload,
    dryRun: mode !== 'import',
    inputFilename: jsonPath.split('/').pop() || null,
  })
   
  console.log(JSON.stringify({
    jobId: result.jobId,
    sourceId: result.sourceId,
    summary: result.result.summary,
  }, null, 2))
}

main().catch((error) => {
   
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
