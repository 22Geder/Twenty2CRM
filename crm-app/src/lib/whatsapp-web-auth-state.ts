/**
 * מצב התחברות WhatsApp Web (creds + signal keys) מאוחסן ב-DB (Postgres) במקום על הדיסק.
 * נחוץ כי Railway מוחק את מערכת הקבצים בכל דיפלוי - DB הוא היחיד ששורד.
 * המבנה תואם בדיוק ל-useMultiFileAuthState הרשמי של Baileys, רק עם Prisma כאחסון.
 */
import { proto } from 'baileys'
import { initAuthCreds, BufferJSON } from 'baileys'
import type { AuthenticationState, SignalDataTypeMap } from 'baileys'
import { prisma } from './prisma'

async function readData(key: string): Promise<unknown | null> {
  const row = await prisma.whatsAppWebAuthState.findUnique({ where: { key } })
  if (!row) return null
  try {
    return JSON.parse(row.value, BufferJSON.reviver)
  } catch {
    return null
  }
}

async function writeData(key: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value, BufferJSON.replacer)
  await prisma.whatsAppWebAuthState.upsert({
    where: { key },
    create: { key, value: serialized },
    update: { value: serialized },
  })
}

async function removeData(key: string): Promise<void> {
  await prisma.whatsAppWebAuthState.delete({ where: { key } }).catch(() => {})
}

export async function createDbAuthState(): Promise<{
  state: AuthenticationState
  saveCreds: () => Promise<void>
}> {
  const creds = ((await readData('creds')) as ReturnType<typeof initAuthCreds>) || initAuthCreds()

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data: Record<string, SignalDataTypeMap[typeof type]> = {}
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}`)
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value as object)
              }
              if (value) data[id] = value as SignalDataTypeMap[typeof type]
            })
          )
          return data
        },
        set: async (data) => {
          const tasks: Promise<void>[] = []
          for (const category of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
            const categoryData = data[category]
            if (!categoryData) continue
            for (const id of Object.keys(categoryData)) {
              const value = categoryData[id]
              const key = `${category}-${id}`
              tasks.push(value ? writeData(key, value) : removeData(key))
            }
          }
          await Promise.all(tasks)
        },
      },
    },
    saveCreds: () => writeData('creds', creds),
  }
}

/** מוחק את כל מצב ההתחברות (logout) - שליחה הבאה תדרוש סריקת QR חדשה. */
export async function clearDbAuthState(): Promise<void> {
  await prisma.whatsAppWebAuthState.deleteMany({})
}
