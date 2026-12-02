import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'

/**
 * Fetch a URL that a member supplied, without letting it reach anything that
 * is not on the public internet.
 *
 * A plain fetch() of a user-supplied URL is a server-side request forgery
 * hole: the hostname can resolve to a private address, a redirect can point
 * at one, and the body can be arbitrarily large or slow. This helper closes
 * each of those:
 *
 *  - only http/https, default ports, no credentials in the URL;
 *  - the address check happens inside the socket's DNS lookup, so the address
 *    that was checked is the address that is connected to (no rebinding gap);
 *  - redirects are followed by hand, and every hop is checked the same way;
 *  - the body is cut off at maxBytes and the whole exchange at timeoutMs.
 */

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeUrlError'
  }
}

// Two lists, because net.BlockList matches IPv4 addresses against IPv4-mapped
// IPv6 rules, which would make a rule for ::ffff:0:0/96 refuse all of IPv4.
const blockedV4 = new net.BlockList()
// Unspecified, private, carrier-grade NAT, loopback, link-local, protocol
// assignments, documentation, benchmarking, multicast, reserved.
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blockedV4.addSubnet(prefix, bits, 'ipv4')
}
const blockedV6 = new net.BlockList()
// Unspecified/loopback, NAT64 (can carry a private IPv4 address), discard,
// documentation, unique-local, link-local, multicast.
for (const [prefix, bits] of [
  ['::', 127], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) {
  blockedV6.addSubnet(prefix, bits, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 4) return !blockedV4.check(address, 'ipv4')
  if (family === 6) {
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:hhhh:hhhh): judge the embedded IPv4 address.
    const mapped = address.toLowerCase().match(/^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/)
    if (mapped) {
      const v4 = mapped[1] ?? [mapped[2], mapped[3]]
        .map((part) => parseInt(part, 16))
        .flatMap((word) => [word >> 8, word & 0xff])
        .join('.')
      return !blockedV4.check(v4, 'ipv4')
    }
    return !blockedV6.check(address, 'ipv6')
  }
  return false
}

function assertSafeUrl(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('Only http and https are allowed')
  if (url.username || url.password) throw new UnsafeUrlError('Credentials in URLs are not allowed')
  if (url.port && url.port !== '80' && url.port !== '443') throw new UnsafeUrlError('Non-default ports are not allowed')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new UnsafeUrlError('Missing host')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new UnsafeUrlError('Host is not public')
  }
  // IP literals never go through the DNS lookup hook, so check them here.
  if (net.isIP(host) && !isPublicAddress(host)) throw new UnsafeUrlError('Address is not public')
}

/** DNS lookup that refuses a name if any address it resolves to is not public. */
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    const cb = callback as (e: NodeJS.ErrnoException | null, a?: unknown, f?: number) => void
    if (err) return cb(err)
    const list = addresses as dns.LookupAddress[]
    if (list.length === 0 || list.some((entry) => !isPublicAddress(entry.address))) {
      return cb(new UnsafeUrlError(`${hostname} does not resolve to a public address`))
    }
    if ((options as dns.LookupOptions).all) return cb(null, list)
    return cb(null, list[0].address, list[0].family)
  })
}

export type SafeFetchResult = {
  status: number
  ok: boolean
  finalUrl: string
  contentType: string
  text: string
  truncated: boolean
}

export type SafeFetchOptions = {
  headers?: Record<string, string>
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** Called for every URL about to be requested, including redirect targets. Throw to refuse. */
  allowUrl?: (url: URL) => void
}

function requestOnce(
  url: URL,
  headers: Record<string, string>,
  deadline: number,
  maxBytes: number
): Promise<{ status: number; location: string | null; contentType: string; text: string; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return reject(new Error('Timed out'))

    const transport = url.protocol === 'https:' ? https : http
    const req = transport.request(
      url,
      { method: 'GET', headers: { ...headers, 'Accept-Encoding': 'gzip, deflate, br' }, lookup: guardedLookup, timeout: remaining },
      (res) => {
        const status = res.statusCode ?? 0
        const location = typeof res.headers.location === 'string' ? res.headers.location : null
        const contentType = String(res.headers['content-type'] ?? '')

        if (status >= 300 && status < 400 && location) {
          res.resume()
          req.destroy()
          return resolve({ status, location, contentType, text: '', truncated: false })
        }

        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase()
        const body =
          encoding === 'gzip' ? res.pipe(zlib.createGunzip())
          : encoding === 'deflate' ? res.pipe(zlib.createInflate())
          : encoding === 'br' ? res.pipe(zlib.createBrotliDecompress())
          : res

        const chunks: Buffer[] = []
        let size = 0
        let done = false
        const finish = (truncated: boolean) => {
          if (done) return
          done = true
          clearTimeout(timer)
          req.destroy()
          resolve({ status, location: null, contentType, text: Buffer.concat(chunks).toString('utf8'), truncated })
        }
        body.on('data', (chunk: Buffer) => {
          if (done) return
          const room = maxBytes - size
          if (chunk.length >= room) {
            chunks.push(chunk.subarray(0, room))
            size = maxBytes
            finish(true)
          } else {
            chunks.push(chunk)
            size += chunk.length
          }
        })
        body.on('end', () => finish(false))
        // A truncated or malformed compressed stream still yields whatever decoded so far.
        body.on('error', () => finish(true))
      }
    )
    const timer = setTimeout(() => req.destroy(new Error('Timed out')), remaining)
    req.on('timeout', () => req.destroy(new Error('Timed out')))
    req.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    req.end()
  })
}

export async function safeFetchText(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 6000
  const maxBytes = options.maxBytes ?? 1_000_000
  const maxRedirects = options.maxRedirects ?? 4
  const deadline = Date.now() + timeoutMs

  let current: URL
  try {
    current = new URL(rawUrl)
  } catch {
    throw new UnsafeUrlError('Invalid URL')
  }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    assertSafeUrl(current)
    options.allowUrl?.(current)
    const result = await requestOnce(current, options.headers ?? {}, deadline, maxBytes)
    if (result.location) {
      try {
        current = new URL(result.location, current)
      } catch {
        throw new UnsafeUrlError('Invalid redirect')
      }
      continue
    }
    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      finalUrl: current.toString(),
      contentType: result.contentType,
      text: result.text,
      truncated: result.truncated,
    }
  }
  throw new UnsafeUrlError('Too many redirects')
}
