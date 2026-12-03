import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import process from 'node:process'

function findWorkspaceRoot(cwd) {
  let directory = cwd
  while (!existsSync(join(directory, 'pnpm-workspace.yaml'))) {
    const parent = dirname(directory)
    if (parent === directory || existsSync(join(directory, '.git')))
      return cwd
    directory = parent
  }
  return directory
}

function formatCount(count, noun) {
  const suffix = count === 1
    ? ''
    : 's'
  return `${count} ${noun}${suffix}`
}

function groupDiagnostics(results, workspaceRoot) {
  const groups = new Map()
  const files = new Set()

  for (const { filePath, messages } of results) {
    if (messages.length === 0)
      continue

    const file = filePath === '<text>'
      ? filePath
      : relative(workspaceRoot, filePath).split(sep).join('/')
    files.add(file)

    for (const { severity, ruleId, message, line, column } of messages) {
      const key = JSON.stringify([severity, ruleId, message])
      let group = groups.get(key)
      if (!group) {
        group = {
          severity,
          ruleId,
          message,
          count: 0,
          files: new Map(),
        }
        groups.set(key, group)
      }

      let locations = group.files.get(file)
      if (!locations) {
        locations = []
        group.files.set(file, locations)
      }

      locations.push(`${line ?? '?'}:${column ?? '?'}`)
      group.count++
    }
  }

  return { groups, fileCount: files.size }
}

function formatCompact(results, workspaceRoot) {
  const { groups, fileCount } = groupDiagnostics(results, workspaceRoot)
  if (groups.size === 0)
    return 'ESLint: OK'

  const lines = []
  const counts = { ERROR: 0, WARN: 0 }
  const sortedGroups = [
    ...groups.values(),
  ].sort((a, b) => b.severity - a.severity)

  for (const { severity, ruleId, message, count, files } of sortedGroups) {
    const level = severity === 2
      ? 'ERROR'
      : 'WARN'
    counts[level] += count
    lines.push('', `${level} ${ruleId ?? '<no rule>'} (${count})`, `  ${message}`)

    for (const [file, locations] of files)
      lines.push(`  ${file}: ${locations.join(', ')}`)
  }

  const summary = `ESLint: ${formatCount(counts.ERROR, 'error')}, ${formatCount(counts.WARN, 'warning')}, ${formatCount(fileCount, 'file')}`
  return [summary, ...lines].join('\n')
}

export default async function format(results, context) {
  const { cwd, color, maxWarningsExceeded } = context
  if (process.env.INFRA_OUTPUT_FORMAT === 'compact')
    return formatCompact(results, findWorkspaceRoot(cwd))

  // Resolve ESLint from the package running lint.
  const require = createRequire(join(cwd, 'package.json'))
  const { ESLint } = require('eslint')
  const stylish = await new ESLint({ cwd }).loadFormatter('stylish')
  return stylish.format(results, { color, maxWarningsExceeded })
}
