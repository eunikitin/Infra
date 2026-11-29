import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ClientError } from './ClientError'
import { document, readJson } from './manifest'

export type Change = () => Promise<void>

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
    return undefined
  }
}

export function planWrite(path: string, before: string | undefined, after: string): Change[] {
  if (before === after) {
    return []
  }
  return [async () => {
    await mkdir(dirname(path), { recursive: true })
    const target = before === undefined ? path : await realpath(path)
    const temporary = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, after, { flag: 'wx', mode: 0o600, flush: true })
      if (await readText(path) !== before || (before !== undefined && await realpath(path) !== target)) {
        throw new ClientError('A configuration file changed during synchronization. Retry the pull.')
      }
      if (before === undefined) {
        const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') {
            throw error
          }
        })
        if (existing) {
          throw new ClientError('A configuration path appeared or points to a missing file.')
        }
      }
      await rename(temporary, target)
    }
    finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') {
          throw error
        }
      })
    }
  }]
}

export function jsonObject(text: string | undefined, label: string) {
  return text === undefined ? {} : document(readJson(text, label), label)
}

export function assignmentValue(text: string, key: string): string | undefined {
  let value: string | undefined
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const entry = assignment(line)
    if (entry?.[1] === key) {
      value = entry[2].trim()
    }
  }
  return value
}

export function updateAssignments(text: string, values: ReadonlyMap<string, string>): string {
  const pending = new Map(values)
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  let result = text.slice(bom.length).replace(/^[^\r\n]+(?:\r?\n|$)/gm, (line) => {
    const entry = assignment(line.trimEnd())
    const key = entry?.[1]
    if (!key || !values.has(key)) {
      return line
    }
    const value = pending.get(key)
    pending.delete(key)
    if (value === undefined) {
      return ''
    }
    const ending = /\r?\n$/.exec(line)?.[0] ?? ''
    return `${key}=${value}${ending}`
  })
  if (pending.size > 0) {
    if (result && !result.endsWith('\n')) {
      result += newline
    }
    result += [...pending].map(([key, value]) => `${key}=${value}${newline}`).join('')
  }
  return bom + result
}

function assignment(line: string): RegExpExecArray | null {
  return /^[\t ]*(?:export[\t ]+)?([^\s=#;]+)[\t ]*=[\t ]*(.*)$/.exec(line)
}
