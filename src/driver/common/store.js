// Facts a device cannot report back, such as names it only accepts. Kept in
// memory; `onChange` hands the whole set over to be saved with the connection.

export class Store {
	constructor(data = {}, onChange = null) {
		this.data = data && typeof data === 'object' && !Array.isArray(data) ? structuredClone(data) : {}
		this.onChange = onChange
	}

	get(section, key) {
		return this.data[section]?.[key]
	}

	set(section, key, value) {
		;(this.data[section] ??= {})[key] = value
		this.onChange?.(structuredClone(this.data))
	}
}
