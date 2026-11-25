export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseBaoResponse(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  }
  catch {
    throw new Error('OpenBao returned invalid JSON.')
  }
}

export function resultData(result: unknown): Record<string, unknown> {
  if (!isRecord(result) || !isRecord(result.data)) {
    throw new Error('OpenBao returned an invalid response data object.')
  }
  return result.data
}
