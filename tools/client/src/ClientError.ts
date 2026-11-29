export class ClientError extends Error {}

export function describeError(error: unknown): string {
  if (error instanceof ClientError) {
    return error.message
  }
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code)
    ? `Operation failed (${code}).`
    : 'Operation failed.'
}
