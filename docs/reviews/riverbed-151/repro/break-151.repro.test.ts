import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MongoClient } from 'mongodb'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { deletePayloadData, sweepAuthArtifacts } from '../../../../src/lib/accountDelete'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const DB_NAME = `break_151_repro_${process.pid}_${Date.now()}`
const MONGO_URL = `mongodb://localhost:27019/${DB_NAME}`

process.env.MONGODB_URL = MONGO_URL
process.env.BASE_URL = 'http://localhost:3023'
process.env.MAILPIT_URL = 'http://localhost:8048'
process.env.PAYLOAD_SECRET = 'test-secret-for-break-151'
process.env.SMTP_PORT = '1025'
process.env.APP_URL = 'http://localhost:3023'

const extractFunctionBody = (source: string, fnName: string): string => {
  const start = source.indexOf(`async function ${fnName}()`)
  if (start === -1) throw new Error(`${fnName} not found in scripts/gate-account-delete.mjs`)
  const rest = source.slice(start)
  const endMatch = rest.match(/\n}\n/)
  if (!endMatch || endMatch.index === undefined) throw new Error(`could not find closing brace for ${fnName}`)
  return rest.slice(0, endMatch.index + 2)
}

let payload: Payload
let client: MongoClient

beforeAll(async () => {
  const config = (await import('@payload-config')).default
  payload = await getPayload({ config })
  client = new MongoClient(MONGO_URL)
  await client.connect()
})

afterAll(async () => {
  try {
    await payload?.destroy?.()
  } catch {
    /* ignore */
  }
  try {
    await client?.db().dropDatabase()
  } finally {
    await client?.close()
  }
})

describe('Finding 1: gate-account-delete runNoUsersRow leaks orphaned _users_versions and failure-path residue', () => {
  it('runNoUsersRow does not orphan _users_versions via bare Mongo users.deleteOne and cleans out-of-scope residue in finally', async () => {
    const db = client.db()
    const stamp = 1799999999999
    const email = `gate-account-delete-${stamp}-no-users-row@riverbed.test`

    // Real Payload + Mongo + cleanupFixtures proof of the mechanism:
    // otpLogin creates a users row and its _users_versions row.
    await payload.create({
      collection: 'users',
      data: { email, name: 'NoUsersRow', password: 'password123456', role: 'reader' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'waitlist',
      data: { email, submittedAt: new Date().toISOString(), sourcePage: '/' },
      overrideAccess: true,
    })
    expect(await db.collection('_users_versions').countDocuments({ 'version.email': email })).toBeGreaterThanOrEqual(1)

    // Deleting users straight in Mongo (as runNoUsersRow currently does) orphans _users_versions.
    await db.collection('users').deleteOne({ email })
    await deletePayloadData(payload, email)
    await sweepAuthArtifacts(db, { id: '665f1f77bcf86cd799439011', email })

    // cleanupFixtures keys on users; with users already deleted it returns {} and leaves _users_versions behind.
    const { cleanupFixtures } = await import('../../../../scripts/_fixture-cleanup.mjs')
    await cleanupFixtures({
      users: new RegExp(`gate-account-delete-${stamp}`, 'i'),
      feeds: new RegExp(`gate-account-delete-${stamp}`, 'i'),
    })
    const orphanedUsersVersions = await db.collection('_users_versions').countDocuments({ 'version.email': email })
    expect(orphanedUsersVersions).toBe(1)

    // Now assert against the real scripts/gate-account-delete.mjs runNoUsersRow implementation:
    const gateSource = readFileSync(path.join(REPO_ROOT, 'scripts/gate-account-delete.mjs'), 'utf8')
    const body = extractFunctionBody(gateSource, 'runNoUsersRow')
    const usesDirectMongoUsersDelete = /db\.collection\(['"]users['"]\)\.deleteOne\(/.test(body)
    const cleansUsersVersions = /versionsCollectionForSlug\(['"]users['"]\)|_users_versions/.test(body)
    const finallyBlock = body.slice(body.lastIndexOf('finally'))
    const finallyCleansWaitlist = /waitlists/.test(finallyBlock) && /WAITLIST_HISTORY/.test(finallyBlock)

    // Fails red while runNoUsersRow deletes users directly in Mongo without removing _users_versions
    // and without a finally cleanup for waitlists/WAITLIST_HISTORY/BA rows.
    expect(
      !usesDirectMongoUsersDelete || cleansUsersVersions,
      'runNoUsersRow deletes users directly in Mongo without removing _users_versions, leaving an orphaned history row after cleanupRun()',
    ).toBe(true)
    expect(
      finallyCleansWaitlist,
      'runNoUsersRow finally block does not clean waitlists and WAITLIST_HISTORY when a run exits early after users is deleted',
    ).toBe(true)
  })
})
