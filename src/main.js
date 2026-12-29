import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { isIPv4 } from 'node:net'
import { configFields, hostOf, DEFAULT_INTERVAL_MS } from './config.js'
import { MODELS } from './families.js'
import { buildCatalog } from './catalog.js'
import { buildActions } from './actions.js'
import { buildFeedbacks, METER_FEEDBACKS } from './feedbacks.js'
import { buildVariables } from './variables.js'
import { buildPresets } from './presets.js'
import { Session } from './session.js'
import { SharedPorts } from './ports/hub.js'
import { setLogSink } from './driver/common/log.js'
import { Store } from './driver/common/store.js'
import { UpgradeScripts } from './upgrades.js'

export { UpgradeScripts }

const WATCHED = ['model', 'simulate', 'bonjour_host', 'host', 'net1_host', 'interval']

export default class SennheiserLegacyInstance extends InstanceBase {
	config = {}
	session = null
	ports = null
	bus = null
	status = null
	live = false
	heard = new Map() // NET 1 address -> name

	async init(config) {
		setLogSink((level, message) => this.log(level, message))
		await this.begin(config)
	}

	async destroy() {
		await this.end()
		setLogSink(null)
	}

	async configUpdated(config) {
		const changed = WATCHED.some((k) => config[k] !== this.config[k])
		if (!changed) {
			// a new label, which the presets carry
			this.config = config
			this.define(true)
			return
		}
		await this.end()
		await this.begin(config)
	}

	getConfigFields() {
		return configFields([...this.heard].map(([host, name]) => ({ host, name })))
	}

	// ---------------------------------------------------------------- lifecycle

	async begin(config) {
		this.config = config
		this.model = MODELS[config.model] ?? MODELS.em3732
		this.interval = Math.min(5000, Math.max(100, Number(config.interval) || DEFAULT_INTERVAL_MS))
		this.status = null
		this.live = false
		this.sent = new Map()
		this.peaks = new Set()
		this.defined = ''
		this.failure = null
		this.describe(this.model.family.outline({ model: this.model.id, remembered: this.remembered() }))

		const { family } = this.model
		const host = config.simulate ? null : hostOf(config)
		if (!config.simulate && !host && family.id !== 'net1') {
			this.updateStatus(InstanceStatus.BadConfig, 'Choose the receiver, or enter its IP address')
			return
		}
		if (host && !isIPv4(host)) {
			this.updateStatus(InstanceStatus.BadConfig, `"${host}" is not an IP address`)
			return
		}
		// names an EM 3532 accepts but never reports, saved with the connection
		this.store = new Store(config.names, (names) => this.save({ names }))
		if (family.shared && !config.simulate) {
			this.ports = new SharedPorts()
			this.ports.on('role', (role) => {
				this.log(
					'debug',
					role === 'hub'
						? 'holding the UDP ports for every connection on this computer'
						: role === 'client'
							? 'sharing the UDP ports another connection holds'
							: 'holding the UDP ports alone',
				)
				if (role === 'alone')
					this.log(
						'warn',
						'the UDP ports cannot be shared with other connections of this module: another program holds the local port they share them through',
					)
			})
			await this.ports.start()
			this.bus = family.createBus(this.ports)
			if (family.id === 'net1') {
				this.bus.on('image', ({ from, net1 }) => {
					if (this.heard.get(from) === net1.name) return
					this.heard.set(from, net1.name)
					if (!host) this.askForNet1()
				})
			}
		}
		if (!config.simulate && !host) {
			// nothing chosen yet: listen, so the configuration can list what is there
			this.askForNet1()
			this.bus.acquire().then(
				() => (this.listening = true),
				(err) =>
					this.updateStatus(
						InstanceStatus.BadConfig,
						`Enter the NET 1's IP address (cannot listen for one: ${err.message})`,
					),
			)
			return
		}
		const session = new Session({
			name: `${this.model.name}${host ? ` at ${host}` : ' (simulated)'}`,
			connect: async () =>
				config.simulate
					? family.simulate(this.model.id, { store: this.store })
					: { unit: family.createUnit({ host, model: this.model.id, bus: this.bus, store: this.store }) },
		})
		this.session = session
		session.on('state', (s) => this.onState(s))
		session.on('open', (unit) => {
			this.unit = unit
			this.describe(unit)
			this.rememberUnit(unit)
		})
		session.on('status', (s) => this.onStatus(s))
		session.start()
	}

	async end() {
		clearTimeout(this.flushTimer)
		this.flushTimer = null
		const { session, ports, bus } = this
		this.session = null
		this.unit = null
		this.ports = null
		this.bus = null
		await session?.close()
		if (this.listening) bus?.release()
		this.listening = false
		await ports?.stop()
	}

	askForNet1() {
		const list = [...this.heard].map(([host, name]) => (name ? `${host} (${name})` : host))
		this.updateStatus(
			InstanceStatus.BadConfig,
			list.length
				? `Choose the NET 1. Heard: ${list.join(', ')}`
				: 'Choose the NET 1, or enter its IP address. None heard yet',
		)
	}

	onState({ phase, message }) {
		if (phase === 'ok') {
			this.live = true
			this.failure = null
			const notes = this.unit?.warnings ?? []
			if (notes.length) this.updateStatus(InstanceStatus.UnknownWarning, notes.join('; '))
			else this.updateStatus(InstanceStatus.Ok)
		} else if (phase === 'connecting') {
			// a retry keeps the reason of the last failure in view
			if (!this.failure) this.updateStatus(InstanceStatus.Connecting)
			return
		} else {
			this.live = false
			this.failure = message
			this.updateStatus(phase === 'lost' ? InstanceStatus.Disconnected : InstanceStatus.ConnectionFailure, message)
			this.flush()
		}
		this.checkAllFeedbacks()
	}

	// ------------------------------------------------------------- definitions

	remembered() {
		const r = this.config.remembered
		return r?.model === this.model.id ? r.data : null
	}

	rememberUnit(unit) {
		const data = this.model.family.remember(unit)
		if (!data || this.config.simulate) return
		const remembered = { model: this.model.id, data: JSON.parse(JSON.stringify(data)) }
		if (JSON.stringify(remembered) !== JSON.stringify(this.config.remembered)) this.save({ remembered })
	}

	save(change) {
		this.config = { ...this.config, ...change }
		this.saveConfig(this.config)
	}

	/** Which receiver types a NET 1 holds, from the unit or from last time. */
	types(unit) {
		const ports = unit?.net1?.ports
		if (ports) return Object.fromEntries(ports.map((p) => [p.port, p.type]))
		return this.remembered()?.types ?? {}
	}

	describe(unit) {
		this.catalog = buildCatalog(this.model.id, unit, this.types(unit))
		// every row, with those the catalog folds into one action
		this.rows = new Map(this.model.family.settings(unit).map((s) => [s.id, s]))
		this.define()
	}

	/** Hand Companion the definitions, when they differ from the ones it has. */
	define(force = false) {
		const { catalog } = this
		const shape = JSON.stringify([catalog.channels, catalog.settings.map((s) => [s.id, s.name, s.value])])
		if (shape === this.defined && !force) return
		this.defined = shape
		this.variables = buildVariables(catalog)
		const definitions = { status: { name: 'Connection Status' }, model: { name: 'Model' } }
		for (const v of this.variables) definitions[v.id] = { name: v.name }
		this.setVariableDefinitions(definitions)
		this.sent = new Map()
		this.setActionDefinitions(buildActions(this, catalog))
		this.setFeedbackDefinitions(buildFeedbacks(this, catalog))
		const { structure, presets } = buildPresets(this.label, catalog, this.variables)
		this.setPresetDefinitions(structure, presets)
		this.flush()
	}

	liveSetting(id) {
		const s = this.rows.get(id)
		if (!s) throw new Error('this receiver does not offer that setting')
		return s
	}

	// ------------------------------------------------------------------ status

	/** Receivers report many times a second; Companion hears of changes at most every `interval`. */
	onStatus(status) {
		this.latest = status
		status.channels.forEach((c, i) => {
			if (c.afPeak) this.peaks.add(i)
		})
		if (this.flushTimer) return
		const wait = Math.max(0, (this.flushedAt ?? 0) + this.interval - Date.now())
		this.flushTimer = setTimeout(() => {
			this.flushTimer = null
			this.settle()
		}, wait)
	}

	settle() {
		if (!this.live || !this.latest) return
		// a peak between two updates is still shown
		const channels = this.latest.channels.map((c, i) => ({ ...c, afPeakHeld: this.peaks.has(i) }))
		this.peaks.clear()
		this.status = { ...this.latest, channels }
		if (this.unit && this.model.family.id === 'net1') {
			const types = JSON.stringify(this.types(this.unit))
			if (types !== this.typesSeen) {
				this.typesSeen = types
				this.describe(this.unit)
				this.rememberUnit(this.unit)
			}
		}
		this.flush()
	}

	flush() {
		this.flushedAt = Date.now()
		const changed = {}
		let meters = false
		let others = false
		const put = (id, value, meter) => {
			if (this.sent.has(id) && this.sent.get(id) === value) return
			this.sent.set(id, value)
			changed[id] = value
			if (meter) meters = true
			else others = true
		}
		put('status', this.live ? 'Connected' : 'Not connected', false)
		put('model', this.unit?.identity?.().model ?? this.model.name, false)
		for (const v of this.variables) {
			// off line, readings are gone; settings keep what was last seen
			if (!this.live && v.meter) put(v.id, '', true)
			else if (this.status) put(v.id, v.read(this.status), v.meter)
		}
		if (!meters && !others) return
		this.setVariableValues(changed)
		if (others) this.checkAllFeedbacks()
		else if (this.model.family.id !== 'net1') this.checkFeedbacks(...METER_FEEDBACKS)
	}
}
