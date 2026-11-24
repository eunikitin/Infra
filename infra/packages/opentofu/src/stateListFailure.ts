interface StateListEvent {
  type?: string
  diagnostic?: { severity?: string, summary?: string, detail?: string }
}

export function stateListFailure(stdout: string): 'empty' | 'decryption-failed' | undefined {
  for (const line of stdout.trim().split(/\r?\n/)) {
    let event: StateListEvent | null
    try {
      event = JSON.parse(line) as StateListEvent | null
    }
    catch {
      continue
    }

    const diagnostic = event?.diagnostic
    if (event?.type !== 'diagnostic' || diagnostic?.severity !== 'error') {
      continue
    }
    if (diagnostic.summary === 'No state file was found'
      || (diagnostic.summary === 'Error loading the state' && diagnostic.detail?.includes('(42P01)'))) {
      return 'empty'
    }
    if (diagnostic.summary === 'Error refreshing the state'
      && diagnostic.detail?.includes('decryption failed for all provided methods')) {
      return 'decryption-failed'
    }
  }
}
