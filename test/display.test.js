import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afShare, drawStatus, rfShares, segments } from '../src/display.js'
import { simulated, until } from './helpers.js'

const ALL = ['rf', 'audio', 'battery', 'mute']

/** The color at a point of the button, or null where it is clear. */
function pixel(picture, x, y) {
	const { width } = picture.imageBufferPosition
	const data = Buffer.from(picture.imageBuffer, 'base64')
	const at = (y * 2 * width + x * 2) * 4
	return data[at + 3] ? [...data.subarray(at, at + 3)] : null
}
const TOP = 19 // the bars' highest segment
const BOTTOM = 55 // and their lowest
const GREEN = [0, 210, 60]
const UNLIT = [58, 58, 58]

test('meters use the scale of each receiver', () => {
	assert.deepEqual(rfShares('em373x', { rfBar: [100, 34] }), [1, 0.34])
	assert.deepEqual(rfShares('em9046', { rf: [-50, -103] }), [1, 0])
	assert.deepEqual(rfShares('em9046', { rf: [-20, -127] }), [1, 0])
	assert.deepEqual(rfShares('net1', { rfPercent: [50, 0] }), [0.5, 0])
	assert.deepEqual(rfShares('net1', { rfBar: [25, 75], rfUv: [9, 90] }), [0.25, 0.75])
	assert.equal(afShare('em373x', { deviation: 75 }), 0.5)
	assert.equal(afShare('em9046', { af: -42 }), 0.5)
	assert.equal(afShare('net1', { afPercent: 20 }), 0.2)
	assert.deepEqual(rfShares('em373x', {}), [0, 0])
	assert.equal(afShare('em9046', { af: null }), 0)
	assert.deepEqual([0, 0.01, 0.5, 1].map(segments), [0, 1, 5, 10])
})

test('the picture shows RF on both antennas, the one in use, and the battery', () => {
	const c = { rfBar: [100, 0], antenna: 'A', deviation: 0, batteryPercent: 100, mute: false }
	const p = drawStatus('em373x', c, ALL)
	const { width, height, drawScale } = p.imageBufferPosition
	assert.deepEqual([width * drawScale, height * drawScale], [72, 58])
	assert.equal(Buffer.from(p.imageBuffer, 'base64').length, width * height * 4)
	assert.deepEqual(pixel(p, 45, TOP), GREEN)
	assert.deepEqual(pixel(p, 54, BOTTOM), UNLIT)
	assert.deepEqual(pixel(p, 44, 10), GREEN, 'A is lit')
	assert.equal(pixel(p, 53, 10), null, 'B is not')
	assert.ok(pixel(p, 2, 49), 'battery')
	assert.equal(pixel(p, 24, 49), null, 'not muted')
	assert.ok(pixel(drawStatus('em373x', { ...c, mute: true }, ALL), 24, 49), 'muted')
})

test('a transmitter on a NET 1 port shows only its AF', () => {
	const p = drawStatus('net1', { transmitter: true, afPercent: 100 }, ALL)
	assert.equal(pixel(p, 45, BOTTOM), null)
	assert.equal(pixel(p, 2, 49), null)
	assert.deepEqual(pixel(p, 63, BOTTOM), GREEN)
})

test('only the chosen icons are drawn, and nothing is lit without readings', () => {
	assert.ok(Buffer.from(drawStatus('em9046', { rf: [-50, -50] }, []).imageBuffer, 'base64').every((b) => b === 0))
	const p = drawStatus('em9046', null, ALL)
	for (const x of [45, 54, 63]) assert.deepEqual(pixel(p, x, BOTTOM), UNLIT)
})

for (const [model, channel] of [
	['em3732', 1],
	['em9046', 1],
	['net1', 1],
])
	test(`${model}: the status display follows the receiver, and says when it is offline`, async () => {
		const h = await simulated(model)
		try {
			const { options } = h.feedbacks.channel_status
			const o = { ...Object.fromEntries(options.map((x) => [x.id, x.default])), channel }
			const show = (extra) => h.test('channel_status', { ...o, ...extra })
			await until(() => h.checked.includes('channel_status'), 5000, 'a meter update to redraw it')
			const seen = new Set()
			await until(() => seen.add(show().imageBuffer).size > 1, 8000, 'the picture to change')
			assert.match(show({ labels: ['frequency'] }).text, /^\d+\.\d{3}$/)
			assert.match(show({ labels: ['rf'] }).text, /^-?\d+ (dBm|µV|%)$/)
			assert.equal(show({ labels: [] }).text, '')
			h.module.live = false
			assert.match(show().text, /Offline$/)
		} finally {
			await h.module.destroy()
		}
	})
