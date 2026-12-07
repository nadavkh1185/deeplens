import { z } from 'zod'
import { limits } from '../../shared/constants/extraction-limits'
import { readBounded } from '../utils/bounded-body'
import { ExtractionError } from '../utils/extraction-error'
import { checkHost } from '../utils/url-validator'

const reply = z.object({ Status: z.literal(0), TC: z.literal(false),
  Answer: z.array(z.object({ name: z.string(), type: z.number(), data: z.string() })).max(64).optional() })
const nameOf = (name: string) => name.toLowerCase().replace(/\.$/, '')
export async function verifyDestination(host: string, signal: AbortSignal, transport = fetch, protectedHosts: ReadonlySet<string> = new Set()) {
  checkHost(host)
  if (protectedHosts.has(host)) throw new ExtractionError('BLOCKED_DESTINATION')
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) return
  let addresses = 0
  const terminals: string[] = []
  try {
    for (const type of [1, 28]) {
      const endpoint = new URL('https://cloudflare-dns.com/dns-query')
      endpoint.searchParams.set('name', host)
      endpoint.searchParams.set('type', String(type))
      const response = await transport(endpoint.href, { signal, redirect: 'manual', headers: { Accept: 'application/dns-json' } })
      if (!response.ok) { void response.body?.cancel(); throw new Error() }
      const bytes = await readBounded(response.body, limits.dnsBytes, signal)
      const records = reply.parse(JSON.parse(new TextDecoder().decode(bytes))).Answer ?? []
      const chain = new Set([host])
      let owner = host
      while (true) {
        const aliases = records.filter(r => nameOf(r.name) === owner && r.type === 5)
        if (!aliases.length) break
        const target = nameOf(aliases[0].data)
        if (aliases.length !== 1 || chain.has(target) || chain.size > 8) throw new Error()
        checkHost(target)
        if (protectedHosts.has(target)) throw new ExtractionError('BLOCKED_DESTINATION')
        chain.add(target)
        owner = target
      }
      terminals.push(owner)
      for (const record of records) {
        if (!chain.has(nameOf(record.name))) throw new Error()
        if (record.type === 5) continue
        if (record.type !== type || nameOf(record.name) !== owner) throw new Error()
        const ip = type === 1 ? z.ipv4().parse(record.data) : '[' + z.ipv6().parse(record.data) + ']'
        checkHost(new URL('https://' + ip).hostname)
        addresses++
      }
    }
    if (!addresses || terminals[0] !== terminals[1]) throw new Error()
  } catch (error) {
    if (error instanceof ExtractionError && error.code === 'BLOCKED_DESTINATION') throw error
    throw new ExtractionError('DNS_RESOLUTION_FAILED')
  }
}
