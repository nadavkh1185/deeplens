export const limits = {
  url: 2048, redirects: 5, deadlineMs: 15_000, htmlBytes: 2 * 1024 * 1024,
  blocks: 250, blockChars: 2000, textChars: 40_000, readableChars: 200, words: 30,
  forms: 20, fields: 100, candidates: 1500, elements: 50_000, dnsBytes: 32_768,
  requestBytes: 4096,
} as const
