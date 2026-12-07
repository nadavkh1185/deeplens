import { limits } from '../../shared/constants/extraction-limits'
import { ExtractionError } from './extraction-error'

function blocked(): never { throw new ExtractionError('BLOCKED_DESTINATION') }

export function checkHost(host: string) {
  if (host.startsWith('[')) {
    // Permit conservative native global-unicast space only. Exclude transition,
    // protocol assignment, documentation and deprecated 6bone prefixes.
    const address = host.slice(1, -1)
    if (!/^[23][0-9a-f]{3}:/.test(address) ||
        /^(?:2001:(?::|[01]?[0-9a-f]{1,2}:|db8:)|2002:|3fff:|3ffe:|2620:4f:8000:)/.test(address)) blocked()
    return
  }
  if (/^[\d.]+$/.test(host)) {
    const [a,b,c] = host.split('.').map(Number)
    if (host === '168.63.129.16' || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99) || (b === 52 && c === 193) ||
        (b === 175 && c === 48) || (b === 31 && c === 196))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)) blocked()
    return
  }
  if (host.length > 253 || !host.includes('.') ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /(?:^|\.)(?:localhost|local|internal|lan|home|corp|test|invalid|onion|arpa|example)$/.test(host)) blocked()
}

export function validateUrl(input: string): URL {
  if (typeof input !== 'string' || input.length > limits.url || !/^https?:\/\//i.test(input) ||
      /[\s\\]/u.test(input) || Array.from(input).some(c => c.charCodeAt(0) < 32)) throw new ExtractionError('INVALID_URL')
  let url: URL
  try { url = new URL(input) } catch { throw new ExtractionError('INVALID_URL') }
  if (url.username || url.password || url.port) blocked()
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  checkHost(url.hostname)
  url.hash = ''
  if (url.href.length > limits.url) throw new ExtractionError('INVALID_URL')
  return url
}
