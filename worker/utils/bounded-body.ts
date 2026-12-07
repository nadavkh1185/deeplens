import { ExtractionError } from './extraction-error'

export async function readBounded(body: ReadableStream<Uint8Array> | null, limit: number, signal?: AbortSignal) {
  const reader = body?.getReader()
  if (!reader) return new Uint8Array()
  let bytes = new Uint8Array(0)
  let size = 0
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    while (true) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) break
      const nextSize = size + value.byteLength
      if (nextSize > limit) {
        cancel()
        throw new ExtractionError('PAGE_TOO_LARGE')
      }
      if (nextSize > bytes.byteLength) {
        const expanded = new Uint8Array(Math.min(limit, Math.max(nextSize, 4096, bytes.byteLength * 2)))
        expanded.set(bytes)
        bytes = expanded
      }
      bytes.set(value, size)
      size = nextSize
    }
    return bytes.subarray(0, size)
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
