// The drivers' log, handed to Companion's. What a receiver actually sent can be
// read back from it; repeats are written once, and dumps are kept short.

const seen = new Set()
const MAX_KEYS = 2000

let sink = null

/** Where log lines go: (level, message) => void, or null for nowhere. */
export function setLogSink(fn) {
	sink = fn
}

export function log(level, message) {
	sink?.(level, message)
}

/** Write `message` the first time `key` is seen (per run). */
export function logOnce(key, level, message) {
	if (seen.has(key)) return false
	if (seen.size >= MAX_KEYS) return false
	seen.add(key)
	log(level, message)
	return true
}

/** A datagram's first bytes as hex, with its full length. */
export function hex(buf, max = 128) {
	const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? [])
	const shown = b
		.subarray(0, max)
		.toString('hex')
		.replace(/(.{8})/g, '$1 ')
		.trim()
	return `${b.length} bytes: ${shown}${b.length > max ? ' …' : ''}`
}

/** Forget what was written, for tests. */
export function resetLog() {
	seen.clear()
}
