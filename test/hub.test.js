import { test } from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import net from 'node:net'
import { SharedPorts, FrameSplitter, encodeFrame } from '../src/ports/hub.js'
import { Em373xBus } from '../src/driver/em373x/bus.js'
import { Em373xUnit, MODELS } from '../src/driver/em373x/unit.js'
import { FakeEm373x } from '../src/driver/fake/fake-em373x.js'
import { until, wait } from './helpers.js'

const freePort = () =>
	new Promise((resolve) => {
		const s = net.createServer().listen(0, '127.0.0.1', () => {
			const { port } = s.address()
			s.close(() => resolve(port))
		})
	})
const bind = (ports, port) =>
	new Promise((resolve, reject) => {
		const s = ports.createSocket()
		s.got = []
		s.once('error', reject)
		s.on('message', (m, r) => s.got.push([m.toString(), r.port]))
		s.bind(port, () => resolve(s))
	})
const udp = (port) =>
	new Promise((resolve) => {
		const s = dgram.createSocket('udp4')
		s.bind(port, '127.0.0.1', () => resolve(s))
	})

test('frames survive being cut up, and rubbish is refused', () => {
	const bytes = Buffer.concat([encodeFrame({ t: 'a' }, Buffer.from('one')), encodeFrame({ t: 'b' })])
	const s = new FrameSplitter()
	const got = [...bytes].flatMap((b) => s.push(Buffer.from([b])))
	assert.deepEqual(
		got.map((f) => [f.header.t, f.payload.toString()]),
		[
			['a', 'one'],
			['b', ''],
		],
	)
	assert.throws(() => new FrameSplitter().push(Buffer.from('GET / HTTP/1.1\r\n')))
})

test('connections share a port: each hears everything and can send from it; another takes over from the hub', async () => {
	const [hubPort, port] = [await freePort(), await freePort()]
	const [a, b, c] = [1, 2, 3].map(() => new SharedPorts({ hubPort }))
	const device = await udp(0)
	const heard = []
	device.on('message', (m, r) => heard.push([m.toString(), r.port]))
	const at = device.address().port
	try {
		await a.start()
		await Promise.all([b.start(), c.start()])
		assert.deepEqual([a.role, b.role, c.role], ['hub', 'client', 'client'])
		assert.deepEqual([a.slot, b.slot, c.slot].sort(), [0, 1, 2])
		const socks = await Promise.all([a, b, c].map((p) => bind(p, port)))
		device.send('hello', port, '127.0.0.1')
		await until(() => socks.every((s) => s.got.length === 1), 2000, 'everyone to hear')
		assert.deepEqual(socks[2].got, [['hello', at]])
		await new Promise((resolve, reject) =>
			socks[1].send(Buffer.from('from b'), at, '127.0.0.1', (e) => (e ? reject(e) : resolve())),
		)
		await until(() => heard.length === 1, 1000, 'the send')
		assert.deepEqual(heard[0], ['from b', port]) // sent from the shared port itself

		const slots = [b.slot, c.slot]
		await a.stop()
		await until(() => [b.role, c.role].sort().join() === 'client,hub' && b.slot !== null, 4000, 'a new hub')
		await wait(200)
		assert.deepEqual([b.slot, c.slot], slots)
		device.send('again', port, '127.0.0.1')
		await until(() => socks[1].got.length === 2 && socks[2].got.length === 2, 2000, 'both to hear the new hub')
	} finally {
		await Promise.all([a, b, c].map((p) => p.stop()))
		device.close()
	}
	// everything is let go
	const again = await udp(port)
	again.close()
})

test('a port another program has open is noticed; one it holds for itself is an error', async () => {
	const [hubPort, port] = [await freePort(), await freePort()]
	const other = dgram.createSocket({ type: 'udp4', reuseAddr: true })
	await new Promise((r) => other.bind(port, r))
	const a = new SharedPorts({ hubPort })
	const b = new SharedPorts({ hubPort })
	try {
		await a.start()
		const [s, t] = [await bind(a, port), await bind(b, port)]
		assert.equal(s.sharedWithOther, true)
		assert.equal(t.sharedWithOther, true)
		const mine = dgram.createSocket('udp4')
		const held = await new Promise((r) => mine.bind(0, () => r(mine.address().port)))
		await assert.rejects(bind(a, held), { code: 'EADDRINUSE' })
		await assert.rejects(bind(b, held), { code: 'EADDRINUSE' })
		mine.close()
		await bind(b, held) // free again: a retry gets it
	} finally {
		await Promise.all([a.stop(), b.stop()])
		other.close()
	}
})

test("a stranger on the hub's port leaves the connection working on its own", async () => {
	const stranger = net.createServer((s) => s.end('no\r\n'))
	await new Promise((r) => stranger.listen(0, '127.0.0.1', r))
	const a = new SharedPorts({ hubPort: stranger.address().port })
	try {
		await a.start()
		assert.equal(a.role, 'alone')
		const port = await freePort()
		const s = await bind(a, port)
		const d = await udp(0)
		d.send('x', port, '127.0.0.1')
		await until(() => s.got.length === 1, 1000, 'the datagram')
		d.close()
	} finally {
		await a.stop()
		stranger.close()
	}
})

test('two receivers on two connections, answering to one port', async () => {
	const [hubPort, port] = [await freePort(), await freePort()]
	const rigs = []
	try {
		for (const receivers of [1, 2]) {
			const ports = new SharedPorts({ hubPort })
			await ports.start()
			const bus = new Em373xBus({
				listenPort: port,
				unicastPort: null,
				multicast: null,
				createSocket: ports.createSocket,
			})
			const fake = await new FakeEm373x({ receivers, replyPort: port }).start()
			bus.devicePort = fake.port
			const unit = new Em373xUnit({
				host: '127.0.0.1',
				model: receivers === 1 ? MODELS.em3731 : MODELS.em3732,
				bus,
				myIp: '127.0.0.1',
			})
			rigs.push({ ports, fake, unit })
			await unit.open()
		}
		await rigs[1].unit.write(1, { squelch: 7 })
		assert.equal(rigs[1].fake.rx[1].squelch, 7)
		// the connection that held the port goes; the other carries on
		await rigs[0].unit.close()
		await rigs[0].fake.stop()
		await rigs[0].ports.stop()
		await until(() => rigs[1].ports.role === 'hub', 4000, 'the takeover')
		await wait(200)
		await rigs[1].unit.write(1, { squelch: 9 })
		assert.equal(rigs[1].fake.rx[1].squelch, 9)
	} finally {
		for (const r of rigs) {
			await r.unit.close()
			await r.fake.stop().catch(() => {})
			await r.ports.stop()
		}
	}
})
