// The shape every family's settings table shares, and the helpers that build it.
//
// A setting: { id, scope, label, group?, access, value, read(status, i), write?(unit, value, ch) }
// `status` is the normalized status a unit reports: { device: {...}, channels: [{...}] }.

/** A refused or malformed write. */
export class SettingError extends Error {
	constructor(status, code, message) {
		super(message)
		this.status = status
		this.code = code
	}
}

export const bad = (msg) => new SettingError(400, 'bad_request', msg)
export const refuse = (msg) => new SettingError(409, 'refused', msg)

export function table() {
	const list = []
	const add = (s) => list.push({ access: s.write ? 'readWrite' : 'readOnly', ...s })
	return {
		list,
		dev: (id, label, group, value, read, write, extra = {}) =>
			add({ id, scope: 'device', label, group, value, read: (st) => read(st.device ?? {}, st), write, ...extra }),
		chan: (id, label, group, value, read, write, extra = {}) =>
			add({
				id,
				scope: 'channel',
				label,
				group,
				value,
				read: (st, i) => read(st.channels?.[i] ?? {}, st),
				write,
				...extra,
			}),
	}
}

export const enumOf = (options) => ({ type: 'enum', options: options.filter((o) => o != null) })

export function pick(options, value, what) {
	const i = typeof value === 'string' ? options.indexOf(value) : -1
	if (i < 0) throw bad(`${what} must be one of: ${options.filter((o) => o != null).join(', ')}`)
	return i
}

/** A number, or text that is one; not null, '' or a boolean. */
export const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
