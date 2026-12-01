import type { Document } from 'yaml'
import { readFile } from 'node:fs/promises'
import { parseDocument } from 'yaml'
import { InvalidYamlDocumentError } from './InvalidYamlDocumentError'

export async function readYamlDocument(path: string, signal?: AbortSignal): Promise<Document> {
  const contents = await readFile(path, { encoding: 'utf8', signal })
  const document = parseDocument(contents)
  if (document.errors.length > 0) {
    throw new InvalidYamlDocumentError(path, document.errors)
  }
  return document
}
