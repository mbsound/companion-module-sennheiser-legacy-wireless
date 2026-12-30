// Remote access is given back whenever this module asked for it, and only then;
// and what receivers do behind the module's back is noticed.

import test from 'node:test'
import assert from 'node:assert/strict'
import { Em373xBus } from '../src/driver/em373x/bus.js'
import { Em373xUnit, MODELS } from '../src/driver/em373x/unit.js'
import { FakeEm373x } from '../src/driver/fake/fake-em373x.js'
import { Em9046Unit } from '../src/driver/em9046/unit.js'
import { buildSettings } from '../src/driver/em9046/settings.js'
import { buildSettings as em373xSettings } from '../src/driver/em373x/settings.js'
import { FakeEm9046 } from '../src/driver/fake/fake-em9046.js'
import { Net1Bus } from '../src/driver/net1/bus.js'
import { Net1Unit } from '../src/driver/net1/unit.js'
import * as N from '../src/driver/net1/packets.js'
import { TYPE } from '../src/driver/net1/types.js'
import { FakeNet1 } from '../src/driver/fake/fake-net1.js'
import { Store } from '../src/driver/common/store.js'
import { until, wait } from './helpers.js'

const LOCAL = '127.0.0.1'

async function em373x(t, timing = {}) {
	const bus = new Em373xBus({ listenPort: 0, unicastPort: null, multicast: null })
	await bus.acquire()
	const fake = await new FakeEm373x({ receivers: 2, replyPort: bus.port }).start()
	bus.devicePort = fake.port
	const make = () => new Em373xUnit({ host: LOCAL, model: MODELS.em3732, bus, myIp: LOCAL, timing })
	const unit = make()
	t.after(async () => {
		await unit.close()
		bus.release()
		await fake.stop()
	})
	return { fake, unit, make }
}

async function em9046(t) {
	const fake = await new FakeEm9046().start()
	const make = (port = fake.port) =>
		new Em9046Unit({ host: LOCAL, port, timing: { pollMs: 150, levelsMs: 100, timeoutMs: 2000 } })
	const unit = make()
	t.after(async () => {
		await unit.close()
		await fake.stop()
	})
	return { fake, unit, make }
}

async function net1(t, options = {}, timing = {}) {
	const bus = new Net1Bus({ listenPort: 0, unicastPort: null, multicast: null, base: 321 })
	await bus.acquire()
	const fake = await new FakeNet1({ replyPort: bus.port, ...options }).start()
	bus.devicePort = fake.port
	const make = () => new Net1Unit({ host: LOCAL, bus, myIp: LOCAL, timing, store: new Store() })
	const unit = make()
	t.after(async () => {
		await unit.close()
		bus.release()
		await fake.stop()
	})
	return { fake, unit, make }
}

test('access this computer already held is used and kept', async (t) => {
	const a = await em373x(t)
	Object.assign(a.fake, { remote: 1, remoteIp: 0x7f000001 })
	await a.unit.open()
	await a.unit.write(0, { squelch: 6 })
	await a.unit.close()
	await wait(80)
	assert.equal(a.fake.remote, 1)

	const b = await em9046(t)
	b.fake.table['mainframe.remoteip'] = LOCAL
	await b.unit.open()
	await b.unit.setFrequency(1, 510)
	await b.unit.close()
	assert.equal(b.fake.table['mainframe.remoteip'], LOCAL)

	const c = await net1(t)
	Object.assign(c.fake, { remote: 1, holder: [127, 0, 0, 1] })
	await c.unit.open()
	await c.unit.setByte(1, 'squelch', 50)
	await c.unit.close()
	await wait(200)
	assert.equal(c.fake.remote, 1)
})

test('closing while access is being taken still gives it back', async (t) => {
	const a = await em373x(t)
	await a.unit.open()
	const real = a.fake.reply.bind(a.fake)
	a.fake.reply = (b, r) => setTimeout(() => real(b, r), 30)
	const w1 = a.unit.write(0, { squelch: 6 }).catch(() => {})
	await wait(10)
	await a.unit.close()
	await w1
	await wait(80)
	assert.equal(a.fake.remote, 0)

	const b = await em9046(t)
	await b.unit.open()
	const w2 = b.unit.setFrequency(1, 510).catch(() => {})
	await until(() => b.fake.table['mainframe.remoteip'])
	await b.unit.close()
	await w2
	assert.equal(b.fake.table['mainframe.remoteip'], '')

	const c = await net1(t)
	await c.unit.open()
	const w3 = c.unit.setByte(1, 'squelch', 50).catch(() => {})
	await until(() => c.fake.remote)
	await c.unit.close()
	await w3
	assert.equal(c.fake.remote, 0)
	assert.deepEqual({ ...c.fake.answer }, { device: 0, error: 0, cmd: 0 })
})

test('access left behind by a dropout is given back after reconnecting', async (t) => {
	const { fake, unit, make } = await net1(t, {}, { lostAfterMs: 600 })
	await unit.open()
	await unit.setByte(1, 'squelch', 50)
	const lost = new Promise((r) => unit.once('lost', r))
	fake.silent = true
	await lost
	fake.silent = false
	const again = make()
	await again.open()
	assert.equal(fake.remote, 1)
	await again.close()
	assert.equal(fake.remote, 0)
})

test('EM 373x: a late status that shows access free does not forget it', async (t) => {
	const { fake, unit } = await em373x(t)
	await unit.open()
	await unit.write(0, { squelch: 6 })
	const late = fake.remote
	fake.remote = 0
	await unit.requestAll()
	await wait(80)
	fake.remote = late
	await unit.requestAll()
	await wait(80)
	await unit.close()
	await wait(80)
	assert.equal(fake.remote, 0)
})

test('EM 373x: a bank changed at the receiver does not mislead a frequency', async (t) => {
	const { fake, unit } = await em373x(t)
	await unit.open()
	const khz = fake.rx[0].userBank[9]
	fake.rx[0].userBank[9] = 600_000
	await unit.setFrequency(0, khz / 1000)
	assert.equal(fake.rx[0].frequencyKhz, khz)
})

test('EM 3732: one silent receiver is not shown with old readings', async (t) => {
	const { fake, unit } = await em373x(t, { statusEveryMs: 30, fullEveryMs: 400 })
	await unit.open()
	await until(() => unit.status.channels[1].txOn)
	const real = fake.reply.bind(fake)
	const second = [0x06120607, 0x06120609, 0x06120610]
	fake.reply = (b, r) => second.includes(b.readUInt32LE(0)) || real(b, r)
	await until(() => /No Answer/.test(unit.status.channels[1].alerts), 3000)
	const [one, two] = unit.status.channels
	assert.equal(two.txOn, false)
	assert.ok(two.lowerMhz > 0 && two.upperMhz > two.lowerMhz) // what it can tune to is not a reading
	assert.equal(two.batteryPercent, null)
	assert.equal(one.txOn, true)
	assert.equal(unit.closed, false)
	fake.reply = real
	await until(() => unit.status.channels[1].txOn, 3000)
	assert.doesNotMatch(unit.status.channels[1].alerts, /No Answer/)
})

test('EM 9046: a preset stored again under the same name does not mislead a frequency', async (t) => {
	const { fake, unit } = await em9046(t)
	await unit.open()
	const khz = unit.presetFrequencies[1][3]
	const key = Object.keys(fake.table).find((k) => /channel_1\.presets\.frequencyArray\./.test(k))
	fake.table[key] = fake.table[key].map((f, i) => (i === 3 ? 600_000 : f))
	await unit.setFrequency(1, khz / 1000)
	assert.equal(Number(fake.table['mainframe.channel_1.presets.frequency']), khz)
})

test('EM 9046: names padded with spaces are read and confirmed', async (t) => {
	const { fake, unit } = await em9046(t)
	const set = fake.set.bind(fake)
	fake.set = (p, v) => set(p, /handheld\.name$/.test(p) ? String(v).padEnd(8) : v)
	fake.table['mainframe.channel_1.handheld.name'] = 'MIC 1   '
	await unit.open()
	assert.equal(unit.channelStatus(1).name, 'MIC 1')
	await unit.setChannel(1, 'handheld.name', 'VOX')
	assert.equal(unit.channelStatus(1).name, 'VOX')
})

test('EM 9046: modules removed, refitted and added while connected are read afresh', async (t) => {
	const { fake, unit } = await em9046(t)
	await unit.open()
	const at = 'mainframe.channel_2.'
	const saved = Object.entries(fake.table).filter(([k]) => k.startsWith(at) && k !== `${at}type`)
	fake.table[`${at}type`] = 'EMReceiverNotAvailable'
	for (const [k] of saved) delete fake.table[k]
	await until(() => !unit.fitted(2))
	assert.equal(unit.channelStatus(2).name, '')
	for (const [k, v] of saved) fake.table[k] = v
	fake.table[`${at}handheld.name`] = 'BACK'
	fake.table[`${at}type`] = 'EMReceiver'
	await until(() => unit.channelStatus(2).name === 'BACK')
	assert.equal([...unit.unknown].filter((k) => k.startsWith(at)).length, 0)
	for (const [k, v] of saved) fake.table[k.replace('channel_2', 'channel_7')] = v
	fake.table['mainframe.channel_7.type'] = 'EMReceiver'
	await until(() => unit.items(7, 'encryption').length)
	await buildSettings(unit)
		.find((s) => s.id === 'encryption')
		.write(unit, 'On', 7)
})

test('NET 1: images heard twice, as on two interfaces, are read', async (t) => {
	const { fake, unit } = await net1(t)
	let seq = 0
	let fragments = 0
	fake.send = function () {
		const all = N.datagrams(this.image(), this.base, seq, { pad: false })
		seq += all.length
		fragments = all.length
		for (const d of all) for (let i = 0; i < 2; i++) this.socket.send(d, this.replyPort, LOCAL)
	}
	await unit.open()
	assert.ok(fragments >= 3)
})

test('NET 1: a receiver swapped while a change waits does not get the old one’s command', async (t) => {
	const { fake, unit } = await net1(t, { ports: { 1: TYPE.EM300G2 } })
	await unit.open()
	const other = new FakeNet1({ ports: { 1: TYPE.EM500G2 } }).receivers.get(1)
	other.pilot = 0
	const change = unit.setByte(1, 'lock', 1)
	change.catch(() => {})
	await wait(20)
	fake.receivers.set(1, other)
	await assert.rejects(change, /changed meanwhile/)
	assert.equal(other.pilot, 0)
})

test('EM 9046: access left by a dropout is given back even if a reconnect fails in between', async (t) => {
	const { fake, unit, make } = await em9046(t)
	await unit.open()
	await unit.setFrequency(1, 510)
	const lost = new Promise((r) => unit.once('lost', r))
	const { client } = unit
	client.setValueForKeyPath = async () => {} // the release does not get through
	unit.lose(new Error('gone'))
	await lost
	await wait(100)
	assert.equal(fake.table['mainframe.remoteip'], LOCAL)
	await assert.rejects(make(1).open()) // nothing listens there
	const again = make()
	await again.open()
	await again.close()
	assert.equal(fake.table['mainframe.remoteip'], '')
})

test('NET 1: access taken again by another session while one closes is still given back', async (t) => {
	const { fake, unit, make } = await net1(t)
	const other = make()
	await unit.open()
	await other.open()
	await unit.setByte(1, 'squelch', 50)
	const closing = unit.close()
	await until(() => !other.net1.remote)
	const change = other.setByte(1, 'squelch', 60)
	await closing
	await change
	assert.equal(fake.remote, 1)
	await other.close()
	assert.equal(fake.remote, 0)
})

test('a frequency exactly at the edge of the range is taken', async (t) => {
	const b = await em9046(t)
	b.fake.table['mainframe.boosterManager.activeRange.maxFrequency'] = 512_050
	await b.unit.open()
	await b.unit.setFrequency(1, 512.05)
	assert.equal(Number(b.fake.table['mainframe.channel_1.presets.frequency']), 512_050)

	const a = await em373x(t)
	await a.unit.open()
	await until(() => a.unit.rx[0].st.lowerKhz)
	const settings = em373xSettings(a.unit)
	const real = a.unit.channelStatus.bind(a.unit)
	a.unit.channelStatus = (...x) => ({ ...real(...x), lowerMhz: 470, upperMhz: 512.05 })
	await settings.find((s) => s.id === 'userChannel5').write(a.unit, 512.05, 1)
	assert.equal(a.fake.rx[0].userBank[4], 512_050)
})
