// Connections come, go, change and share ports without leaving anything behind.

import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import net from 'node:net'
import os from 'node:os'
import { SharedPorts, encodeFrame, HUB_PORT } from '../src/ports/hub.js'
import { Net1Bus } from '../src/driver/net1/bus.js'
import { Net1Unit } from '../src/driver/net1/unit.js'
import { FakeNet1 } from '../src/driver/fake/fake-net1.js'
import { Store } from '../src/driver/common/store.js'
import { host, simulated, until, wait } from './helpers.js'

const LOCAL = '127.0.0.1'

const listen = (server, port = 0) => new Promise((r) => server.listen(port, LOCAL, () => r(server.address().port)))
async function freePort() {
	const s = net.createServer()
	const port = await listen(s)
	await new Promise((r) => s.close(r))
	return port
}
const open = (ports, port) =>
	new Promise((resolve, reject) => {
		const s = ports.createSocket()
		s.got = 0
		s.on('message', () => (s.got += 1))
		s.once('error', reject)
		s.bind(port, () => resolve(s))
	})
/** Whether no socket on this computer has `port` open. */
const free = (port) =>
	new Promise((resolve) => {
		const s = dgram.createSocket('udp4')
		s.once('error', () => resolve(false))
		s.bind({ port, exclusive: true }, () => s.close(() => resolve(true)))
	})

test('ports stopped while one is opening leave it closed', async () => {
	const port = await freePort()
	const ports = new SharedPorts({ hubPort: await freePort() })
	await ports.start()
	const s = ports.createSocket()
	s.on('error', () => {})
	s.bind(port, () => {})
	await wait(0)
	await ports.stop()
	await wait(200)
	assert.equal(await free(port), true)
})

test('connections that could not share the ports do so once they can', async (t) => {
	const [hubPort, port] = [await freePort(), await freePort()]
	const silent = net.createServer((s) => s.on('error', () => {}))
	const held = new Set()
	silent.on('connection', (s) => held.add(s))
	await listen(silent, hubPort)
	const all = [1, 2].map(() => new SharedPorts({ hubPort, rejoinMs: 200 }))
	t.after(() => Promise.all(all.map((p) => p.stop())))
	const began = performance.now()
	await Promise.all(all.map((p) => p.start()))
	assert.deepEqual(
		all.map((p) => p.role),
		['alone', 'alone'],
	)
	assert.ok(performance.now() - began < 5000)
	const socks = await Promise.all(all.map((p) => open(p, port)))
	for (const s of held) s.destroy()
	await new Promise((r) => silent.close(r))
	await until(
		() =>
			all
				.map((p) => p.role)
				.sort()
				.join() === 'client,hub',
		6000,
		'the ports to be shared',
	)
	const sender = dgram.createSocket('udp4')
	await until(() => {
		sender.send('x', port, LOCAL)
		return socks.every((s) => s.got > 0)
	}, 3000)
	sender.close()
	assert.notEqual(all[0].slot, all[1].slot)
})

test('a hub that hangs without closing is given up', async (t) => {
	const hubPort = await freePort()
	// greets the first connection, then never answers again
	let greeted = false
	const hung = net.createServer((s) => {
		s.on('error', () => {})
		if (greeted) return
		greeted = true
		s.once('data', () => s.write(encodeFrame({ t: 'hello', hello: 'companion-sennheiser-legacy/1', slot: 1 })))
	})
	await listen(hung, hubPort)
	const ports = new SharedPorts({ hubPort, rejoinMs: 60_000 })
	t.after(async () => {
		await ports.stop()
		hung.close()
	})
	await ports.start()
	assert.equal(ports.role, 'client')
	const link = ports.link
	await until(() => link.destroyed, 6000, 'the hub to be given up')
	await until(() => ports.role === 'alone', 6000, 'the ports to be opened without it')
	assert.equal(ports.sends.size, 0)
})

test('a configuration for another receiver shows nothing of the last one', async (t) => {
	const h = await simulated('em3732')
	t.after(() => h.module.destroy())
	await until(() => h.values.rx1_name && h.values.rx1_transmitter === true)
	await h.module.configUpdated({ model: 'em3732', host: '' })
	assert.equal(h.values.rx1_name, '')
	assert.equal(h.values.rx1_frequency, '')
	assert.equal(h.values.rx1_transmitter, '')
	assert.equal(h.values.status, 'Not connected')
})

test('a save while the configuration changes keeps the new one', async (t) => {
	const h = await simulated('em3732')
	t.after(() => h.module.destroy())
	const end = h.module.end.bind(h.module)
	h.module.end = async () => {
		h.module.save({ names: { late: true } })
		await end()
	}
	await h.module.configUpdated({ model: 'em3732', simulate: true, interval: 500 })
	assert.equal(h.saved.interval, 500)
	assert.deepEqual(h.saved.names, { late: true })
})

test('a clock set back does not freeze the readings', async (t) => {
	const h = await simulated('em3732')
	const real = Date.now
	t.after(() => {
		Date.now = real
		return h.module.destroy()
	})
	const back = real() - 3_600_000
	Date.now = () => back
	h.fake.rx[0].name = 'LATER'
	const end = performance.now() + 8000
	while (h.values.rx1_name !== 'LATER' && performance.now() < end) await wait(50)
	assert.equal(h.values.rx1_name, 'LATER')
})

test('starting does not wait for a silent program on the shared port', async (t) => {
	const silent = net.createServer((s) => s.on('error', () => {}))
	const busy = await new Promise((r) => {
		silent.once('error', () => r(true))
		silent.listen(HUB_PORT, LOCAL, () => r(false))
	})
	if (busy) return t.skip('the shared port is in use on this computer')
	const h = host()
	t.after(async () => {
		await h.module.destroy()
		silent.close()
	})
	const began = performance.now()
	await h.module.init({ model: 'em3732', host: '192.0.2.10' })
	assert.ok(performance.now() - began < 500)
	assert.equal(h.status, 'connecting')
	await h.module.configUpdated({ model: 'em3732', simulate: true })
	assert.ok(performance.now() - began < 1500)
	await until(() => h.status === 'ok')
})

test('a search for NET 1 units goes on after its port was busy, and never speaks for a later session', async (t) => {
	const h = host()
	t.after(() => h.module.destroy())
	const { bus } = {
		bus: {
			tries: 0,
			async acquire() {
				this.tries += 1
				if (this.tries === 1) throw new Error('busy')
			},
			release() {
				this.released = true
			},
		},
	}
	t.mock.timers.enable({ apis: ['setTimeout'] })
	h.module.bus = bus
	await h.module.listen(bus)
	assert.match(h.message, /cannot listen/)
	t.mock.timers.tick(5000)
	await new Promise((r) => setImmediate(r))
	assert.equal(bus.tries, 2)
	assert.match(h.message, /Choose the NET 1/)
	t.mock.timers.reset()
	h.module.listening = false
	h.module.updateStatus('ok')
	let refuse
	const slow = { acquire: () => new Promise((_, reject) => (refuse = reject)) }
	h.module.bus = slow
	const waiting = h.module.listen(slow)
	h.module.bus = null
	refuse(new Error('late'))
	await waiting
	assert.equal(h.status, 'ok')
})

test('a network that comes up later is joined', async (t) => {
	const real = os.networkInterfaces
	t.after(() => (os.networkInterfaces = real))
	os.networkInterfaces = () => ({})
	const joined = []
	const createSocket = () => {
		const s = dgram.createSocket({ type: 'udp4', reuseAddr: true })
		s.addMembership = (group, addr) => joined.push(addr)
		return s
	}
	const bus = new Net1Bus({ listenPort: 0, unicastPort: null, createSocket, joinEveryMs: 50 })
	await bus.acquire()
	t.after(() => bus.release())
	os.networkInterfaces = () => ({ en9: [{ family: 'IPv4', internal: false, address: '192.0.2.30' }] })
	await until(() => joined.includes('192.0.2.30'), 2000)
})

test('NET 1: closing one of two connections keeps the other’s waiting transmitter settings', async (t) => {
	const bus = new Net1Bus({ listenPort: 0, unicastPort: null, multicast: null, base: 321 })
	await bus.acquire()
	const fake = await new FakeNet1({ replyPort: bus.port }).start()
	bus.devicePort = fake.port
	const units = [1, 2].map(() => new Net1Unit({ host: LOCAL, bus, myIp: LOCAL, store: new Store() }))
	t.after(async () => {
		for (const u of units) await u.close()
		bus.release()
		await fake.stop()
	})
	for (const u of units) await u.open()
	await units[0].setByte(1, 'squelch', 50)
	await units[1].setTransmitter(1, 'rfPower', 3, 0, 3, 5, 'High')
	await until(() => (fake.records.get(1)?.[3] & 7) === 5)
	await units[0].close()
	await wait(500)
	assert.equal(fake.records.get(1)[3] & 7, 5)
	assert.equal(fake.remote, 1)
})
