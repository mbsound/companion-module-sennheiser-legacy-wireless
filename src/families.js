// Each kind of receiver: how to reach it, simulate it, and what it offers.

import { Em373xUnit, MODELS as EM373X } from './driver/em373x/unit.js'
import { Em373xBus } from './driver/em373x/bus.js'
import { buildSettings as em373xSettings } from './driver/em373x/settings.js'
import { CHANNELS_PER_BANK, isBlocked } from './driver/em373x/packets.js'
import { Em9046Unit, CHANNELS as EM9046_CHANNELS, PORT as EM9046_PORT } from './driver/em9046/unit.js'
import { buildSettings as em9046Settings } from './driver/em9046/settings.js'
import { Net1Unit } from './driver/net1/unit.js'
import { Net1Bus } from './driver/net1/bus.js'
import { PORTS as NET1_PORTS } from './driver/net1/packets.js'
import { TYPES as NET1_TYPES, TYPE_NAMES } from './driver/net1/types.js'
import { buildSettings as net1Settings } from './driver/net1/settings.js'
import { Store } from './driver/common/store.js'
import { localAddresses } from './driver/em373x/bus.js'
import { FakeEm373x } from './driver/fake/fake-em373x.js'
import { FakeEm9046 } from './driver/fake/fake-em9046.js'
import { FakeNet1 } from './driver/fake/fake-net1.js'

/** The next value after `current` in `list`, wrapping; the first or last when it is not in it. */
export function stepIn(list, current, by) {
	if (!list.length) return null
	const i = list.indexOf(current)
	if (i < 0) return by > 0 ? list[0] : list[list.length - 1]
	return list[(((i + by) % list.length) + list.length) % list.length]
}

const refuse = (message) => new Error(message)

const em373x = {
	id: 'em373x',
	word: 'Receiver',
	prefix: 'rx',
	shared: true,
	settings: em373xSettings,
	createBus: (ports) => new Em373xBus({ createSocket: ports.createSocket }),
	createUnit: ({ host, model, bus }) => new Em373xUnit({ host, model: EM373X[model], bus }),
	/** A unit that is never opened, to describe the settings before there is a connection. */
	outline: ({ model }) => new Em373xUnit({ host: '0.0.0.0', model: EM373X[model], bus: {}, myIp: '0.0.0.0' }),
	async simulate(model) {
		const bus = new Em373xBus({ listenPort: 0, unicastPort: null, multicast: null })
		await bus.acquire()
		const fake = await new FakeEm373x({ receivers: EM373X[model].receivers, replyPort: bus.port }).start()
		bus.devicePort = fake.port
		fake.animate()
		const unit = new Em373xUnit({ host: '127.0.0.1', model: EM373X[model], bus, myIp: '127.0.0.1' })
		return {
			unit,
			fake,
			async stop() {
				bus.release()
				await fake.stop()
			},
		}
	},
	/** The next or previous channel of the current bank that holds a frequency. */
	stepChannel(unit, ch, by) {
		const r = unit.rx[ch - 1]
		const bank = r.a1.bank ?? 1
		const usable = []
		for (let n = 1; n <= CHANNELS_PER_BANK; n++)
			if (unit.presetFrequency(ch - 1, bank, n) && !isBlocked(r.a1, bank, n)) usable.push(n)
		const next = stepIn(usable, r.a1.channel, by)
		if (next == null) throw refuse('the bank holds no usable channel')
		return unit.selectChannel(ch - 1, next)
	},
	remember: () => null,
}

const em9046 = {
	id: 'em9046',
	word: 'Channel',
	prefix: 'ch',
	shared: false,
	settings: em9046Settings,
	createUnit: ({ host }) => new Em9046Unit({ host, port: EM9046_PORT }),
	/** Its option lists come from the receiver, so before a first connection only the plain settings are known. */
	outline({ remembered }) {
		const unit = new Em9046Unit({ host: '0.0.0.0' })
		unit.lists = remembered?.lists ?? {}
		unit.values = remembered?.values ?? {}
		return unit
	},
	async simulate() {
		const fake = await new FakeEm9046().start()
		fake.animate()
		return { unit: new Em9046Unit({ host: '127.0.0.1', port: fake.port }), fake, stop: () => fake.stop() }
	},
	stepChannel(unit, ch, by) {
		const count = unit.items(ch, 'presets.presetlist').length
		const at = unit.channelStatus(ch).presetIndex
		const next = stepIn(
			Array.from({ length: count }, (_, i) => i),
			at,
			by,
		)
		if (next == null) throw refuse(`channel ${ch} has no presets`)
		return unit.setPreset(ch, next)
	},
	remember(unit) {
		const values = {}
		for (const [k, v] of Object.entries(unit.values))
			if (/\.type$|activeRange\.(min|max)Frequency$/.test(k)) values[k] = v?.valueOf?.() ?? v
		return { lists: unit.lists, values }
	},
}

const net1 = {
	id: 'net1',
	word: 'Port',
	prefix: 'port',
	shared: true,
	settings: net1Settings,
	// each controller on a network needs an address of its own: from this computer's, and the slot this connection has
	createBus(ports) {
		const address = () => {
			const last = Number(localAddresses()[0]?.split('.')[3] ?? 0)
			return (11 + ((last + 40 + (ports.slot ?? 0)) % 89)) * 10000
		}
		const bus = new Net1Bus({ createSocket: ports.createSocket, base: address() })
		// the slot is known once the ports are shared, and may change with who shares them
		ports.on('role', () => (bus.base = address()))
		return bus
	},
	createUnit: ({ host, bus, store }) => new Net1Unit({ host, bus, store }),
	outline: () => new Net1Unit({ host: '0.0.0.0', bus: {}, myIp: '0.0.0.0', store: new Store() }),
	async simulate(model, { store }) {
		const bus = new Net1Bus({ listenPort: 0, unicastPort: null, multicast: null })
		await bus.acquire()
		const fake = await new FakeNet1({ replyPort: bus.port }).start()
		bus.devicePort = fake.port
		fake.animate()
		return {
			unit: new Net1Unit({ host: '127.0.0.1', bus, myIp: '127.0.0.1', store }),
			fake,
			async stop() {
				bus.release()
				await fake.stop()
			},
		}
	},
	stepChannel(unit, ch, by) {
		const c = unit.channelStatus(ch)
		if (c.kind === 'em3532') {
			const next = stepIn(
				c.table.map((e) => e.channel).sort((a, b) => a - b),
				c.channelNumber,
				by,
			)
			if (next == null) throw refuse(`the receiver on port ${ch} has no channels`)
			return unit.selectEm3532Channel(ch, next)
		}
		if (!c.banks) throw refuse(`port ${ch} holds no receiver with channels`)
		const usable = (c.banks[c.bank] ?? []).map((khz, i) => (khz ? i + 1 : 0)).filter(Boolean)
		const next = stepIn(usable, c.channel, by)
		if (next == null) throw refuse('the bank holds no usable channel')
		return unit.selectG2Preset(ch, c.bank, next)
	},
	/** Which receiver type is on each port. */
	remember: (unit) => ({ types: Object.fromEntries((unit.net1?.ports ?? []).map((p) => [p.port, p.type])) }),
}

export { TYPE_NAMES, NET1_TYPES }

export const MODELS = Object.freeze({
	em3731: { id: 'em3731', name: 'EM 3731', family: em373x, channels: 1 },
	em3732: { id: 'em3732', name: 'EM 3732', family: em373x, channels: 2 },
	em3732com: { id: 'em3732com', name: 'EM 3732 COM', family: em373x, channels: 2, com: true },
	em9046: { id: 'em9046', name: 'EM 9046', family: em9046, channels: EM9046_CHANNELS },
	net1: { id: 'net1', name: 'NET 1', family: net1, channels: NET1_PORTS },
})
