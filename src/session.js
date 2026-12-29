// One receiver's session: opens it, keeps it open, and runs changes one at a time.
//
// Events: 'state' ({ phase, message }) with phase connecting | ok | lost |
// failed; 'open' (unit); 'status' (status), as often as the receiver reports.

import { EventEmitter } from 'node:events'
import { log, logOnce } from './driver/common/log.js'

const RETRY_MS = [1000, 2000, 5000, 10_000, 20_000, 30_000]

export class Session extends EventEmitter {
	/** `connect()` resolves { unit (not yet opened), stop?() }. */
	constructor({ name, connect, retryMs = RETRY_MS }) {
		super()
		this.name = name
		this.connect = connect
		this.retryMs = retryMs
		this.unit = null
		this.rig = null
		this.attempt = 0
		this.closed = false
		this.writes = Promise.resolve()
	}

	start() {
		this.running = this.open()
		return this.running
	}

	async open() {
		if (this.closed) return
		this.emit('state', { phase: 'connecting', message: null })
		let rig = null
		try {
			rig = await this.connect()
			const { unit } = rig
			const identity = await unit.open()
			if (this.closed) {
				await unit.close()
				await rig.stop?.()
				return
			}
			this.rig = rig
			this.unit = unit
			this.attempt = 0
			const current = (fn) => (arg) => {
				if (this.unit === unit) fn(arg)
			}
			unit.on(
				'status',
				current((s) => this.emit('status', s)),
			)
			unit.on(
				'meters',
				current((s) => this.emit('status', s)),
			)
			unit.on(
				'lost',
				current((err) => this.lost(err)),
			)
			logOnce(
				`opened:${JSON.stringify(identity)}`,
				'info',
				`${this.name}: connected, reports ${JSON.stringify(identity)}`,
			)
			for (const w of unit.warnings ?? []) logOnce(`warning:${w}`, 'warn', w)
			this.emit('open', unit)
			this.emit('state', { phase: 'ok', message: null })
			this.emit('status', unit.status)
		} catch (err) {
			const notes = rig?.unit?.warnings ?? []
			await rig?.unit?.close?.().catch(() => {})
			await rig?.stop?.().catch(() => {})
			if (this.closed) return
			const taken =
				err.code === 'EADDRINUSE'
					? 'a UDP port the receivers need is held by another program on this computer'
					: err.message
			const message = [taken, ...notes].join('; ')
			logOnce(`failed:${message}`, 'warn', `${this.name}: ${message}`)
			this.emit('state', { phase: 'failed', message })
			this.retry()
		}
	}

	lost(err) {
		const rig = this.rig
		this.unit = null
		this.rig = null
		rig?.stop?.()?.catch?.(() => {})
		if (this.closed) return
		log('warn', `${this.name}: connection lost (${err?.message ?? err})`)
		this.emit('state', { phase: 'lost', message: err?.message ?? String(err) })
		this.retry()
	}

	retry() {
		const wait = this.retryMs[Math.min(this.attempt, this.retryMs.length - 1)]
		this.attempt += 1
		this.timer = setTimeout(() => this.start(), wait)
	}

	/** Run `job(unit)` after the changes already under way. */
	change(job) {
		const run = async () => {
			if (!this.unit) throw new Error(`${this.name} is not connected; nothing was changed`)
			return job(this.unit)
		}
		const result = this.writes.then(run, run)
		this.writes = result.catch(() => {})
		return result
	}

	async close() {
		this.closed = true
		clearTimeout(this.timer)
		const { unit, rig } = this
		this.unit = null
		this.rig = null
		await unit?.close().catch(() => {})
		await rig?.stop?.()?.catch?.(() => {})
	}
}
