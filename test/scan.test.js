// The drivers can also sweep; the module does not offer it, but the code is carried with its tests.

import test from 'node:test'
import assert from 'node:assert/strict'
import { Em373xBus } from '../src/driver/em373x/bus.js'
import { Em373xUnit, MODELS, scanGaps } from '../src/driver/em373x/unit.js'
import * as P373 from '../src/driver/em373x/packets.js'
import { FakeEm373x } from '../src/driver/fake/fake-em373x.js'
import { Em9046Unit, missingRuns } from '../src/driver/em9046/unit.js'
import { FakeEm9046 } from '../src/driver/fake/fake-em9046.js'

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

test('the points a sweep is missing are found', () => {
	const levels = new Map([
		[500_000, -100],
		[500_075, -70],
		[500_100, -80],
	])
	assert.deepEqual(missingRuns(levels, 500_000, 500_150), [
		[500_025, 500_050],
		[500_125, 500_150],
	])
	assert.deepEqual(scanGaps(new Map([[500_000, 1]]), 500_000, 505_000), [500_000, 502_500, 505_000])
})

test('EM 3731/3732 scan packets', () => {
	const start = P373.scanControl(1, 518_000, 540_000, true)
	assert.equal(start.length, 0x35)
	assert.equal(start.readUInt32LE(0), 0xc9de1886)
	assert.deepEqual(P373.parseScanStatus(start), { startKhz: 518_000, stopKhz: 540_000, running: true })
	assert.equal(start.readUInt16LE(0x27), 25)
	const stop = P373.scanControl(0, 0, 0, false)
	assert.deepEqual([...stop.subarray(0x31, 0x35)], [0, 0, 0, 1])
	assert.deepEqual(P373.parseScanStatus(stop), { startKhz: null, stopKhz: null, running: false })
	const result = P373.scanResultPacket(0, [
		{ khz: 518_000, uv: 12 },
		{ khz: 518_025, uv: 300 },
	])
	assert.deepEqual(P373.parseScanResult(result).points, [
		{ khz: 518_000, uv: 12 },
		{ khz: 518_025, uv: 300 },
	])
	const again = P373.scanReRequest(0, 520_500, '192.0.2.10')
	assert.equal(again.readUInt32LE(0x1f), 520_500)
	assert.equal(again.readUInt16LE(0x277), 1)
})

test('EM 3732: a receiver sweeps its range; blocks that do not arrive are asked for again', async () => {
	const bus = new Em373xBus({ listenPort: 0, unicastPort: null, multicast: null })
	await bus.acquire()
	const fake = await new FakeEm373x({ receivers: 2, replyPort: bus.port }).start()
	bus.devicePort = fake.port
	const unit = new Em373xUnit({ host: '127.0.0.1', model: MODELS.em3732, bus, myIp: '127.0.0.1' })
	try {
		await unit.open()
		fake.dropScanBlocks = new Set([1, 4])
		const { levels, filled } = await unit.scan(1, 518_000, 540_000)
		assert.equal(levels.size, 881)
		assert.equal(filled, 0)
		assert.ok(
			fake.received.some((r) => r.kind === 'scanResult'),
			'missing blocks were asked for',
		)
		// the strongest point is the carrier the simulator puts at 539.3 MHz
		const [peak] = [...levels].sort((a, b) => b[1] - a[1])[0]
		assert.equal(peak, 539_300)
		// a scan refused because remote access is someone else's
		fake.remote = 1
		fake.remoteIp = P373.ipToU32('192.0.2.9')
		await unit.requestAll()
		await delay(100)
		await assert.rejects(unit.scan(0, 518_000, 520_000), /another computer/)
	} finally {
		await unit.close()
		bus.release()
		await fake.stop()
	}
})

test('EM 9046: a channel sweeps in chunks, long gaps are measured again, and its state is given back', async () => {
	const fake = await new FakeEm9046().start()
	fake.animate()
	const unit = new Em9046Unit({ host: '127.0.0.1', port: fake.port })
	try {
		await unit.open()
		fake.table['mainframe.channel_6.state.selectedItem'] = 'standby'
		// the simulator leaves out points 10 and 30–37 of every chunk
		fake.dropScanSteps = new Set([10, 30, 31, 32, 33, 34, 35, 36, 37])
		const { levels, filled } = await unit.scan(6, 500_000, 504_000)
		// 161 points in 3 chunks: the 8-point runs are measured again, the single ones are left to fill
		assert.equal(levels.size + filled, 161)
		assert.ok(filled > 0 && filled <= 6, `filled ${filled}`)
		assert.ok(missingRuns(levels, 500_000, 504_000).every(([a, b]) => (b - a) / 25 + 1 < 6))
		// the strongest points are the simulated channels' own carriers
		const [peak] = [...levels].sort((a, b) => b[1] - a[1])[0]
		assert.ok([501_250, 502_500, 503_750].includes(peak), `peak at ${peak}`)
		await delay(200)
		assert.equal(fake.table['mainframe.channel_6.state.selectedItem'], 'standby')
		assert.equal(fake.table['mainframe.channel_6.scanSteps'], 0)
		const writes = fake.sets.filter((w) => /channel_6\.(scanFine|startFrequency|scanSteps)$/.test(w.path)).slice(0, 3)
		assert.deepEqual(
			writes.map((w) => [w.path.split('.').pop(), w.value]),
			[
				['scanFine', 1],
				['startFrequency', 499_975],
				['scanSteps', 80],
			],
		)
		await assert.rejects(unit.scan(7, 500_000, 501_000), /no receiver module/)
	} finally {
		await unit.close()
		await fake.stop()
	}
})
