// What Companion is offered and shown stays true to the receiver.

import test from 'node:test'
import assert from 'node:assert/strict'
import { simulated, until, wait } from './helpers.js'

const range = 'mainframe.boosterManager.activeRange.'

async function run(t, model, config) {
	const h = await simulated(model, config)
	t.after(() => h.module.destroy())
	return h
}

test('EM 9046: limits and choices follow the receiver', async (t) => {
	const h = await run(t, 'em9046')
	const field = (id) => h.actions[id].options.find((o) => o.id === 'value')
	h.fake.table[`${range}maxFrequency`] = 638_000
	await until(() => field('frequency').max === 638)
	const before = h.fake.table['mainframe.channel_1.presets.frequency']
	await assert.rejects(h.act('frequency', { channel: 1, value: 700 }), /outside the receiver's range/)
	assert.equal(h.fake.table['mainframe.channel_1.presets.frequency'], before)
	h.fake.table['mainframe.channel_1.presets.presetlist.items'] = Array.from({ length: 20 }, (_, i) => `2.${i + 1}`)
	await until(() => field('preset').choices.length === 20)
	assert.equal(h.feedbacks.is_preset.options.find((o) => o.id === 'value').choices.length, 20)
})

test('NET 1: a frequency outside the range is refused, not moved to the edge', async (t) => {
	const h = await run(t, 'net1')
	await until(() => h.values.port1_frequency && h.values.port3_frequency)
	for (const n of [1, 3]) {
		const before = h.values[`port${n}_frequency`]
		await assert.rejects(h.act('frequency', { channel: n, value: 900 }), /outside the receiver's range/)
		await wait(250)
		assert.equal(h.values[`port${n}_frequency`], before)
	}
})

test('readings are blank while off line; settings stay', async (t) => {
	for (const model of ['em3732', 'em9046', 'net1']) {
		const h = await run(t, model)
		const id = { em3732: 'rx1', em9046: 'ch1', net1: 'port1' }[model]
		await until(() => h.values[`${id}_transmitter`] !== '' && h.values[`${id}_frequency`])
		h.module.session.connect = async () => {
			throw new Error('gone')
		}
		h.module.session.lost(new Error('gone'))
		assert.equal(h.values[`${id}_transmitter`], '')
		assert.equal(h.values[`${id}_battery`], '')
		assert.equal(h.values[`${id}_alerts`], '')
		assert.notEqual(h.values[`${id}_frequency`], '')
	}
})

test('after a reconnect nothing from before the outage is shown as current', async (t) => {
	const h = await run(t, 'em3732', { interval: 3000 })
	const { session } = h.module
	const connect = session.connect
	session.connect = async () => {
		const rig = await connect()
		clearInterval(rig.fake.timer)
		rig.fake.rx[0].mute = 1
		return rig
	}
	session.lost(new Error('gone'))
	await until(() => h.status !== 'ok')
	await until(() => h.status === 'ok')
	assert.equal(h.values.status, 'Connected')
	assert.equal(h.test('muted', { channel: 1 }), true)
	assert.equal(h.values.rx1_muted, true)
})

test('NET 1: Toggle switches a transmitter setting back and forth', async (t) => {
	const h = await run(t, 'net1')
	await until(() => h.values.port3_tx_pilot === 'On')
	const queued = () => (h.fake.records.get(3)[3] >> 6) & 3
	await h.act('tx_pilot', { channel: 3, value: 'Toggle' })
	await until(() => queued() === 0, 3000)
	await h.act('tx_pilot', { channel: 3, value: 'Toggle' })
	await until(() => queued() === 2, 3000)
})

test('Step Frequency moves by whole steps of the receiver, both ways', async (t) => {
	for (const [model, id, n] of [
		['em3732', 'rx1', 1],
		['em9046', 'ch1', 1],
		['net1', 'port3', 3],
	]) {
		const h = await run(t, model)
		const mhz = () => Number(h.values[`${id}_frequency`])
		await until(mhz)
		const start = mhz()
		await h.act('frequency_step', { channel: n, direction: 'up', step: 10 })
		await until(() => Math.abs(mhz() - start - 0.025) < 1e-6)
		await h.act('frequency_step', { channel: n, direction: 'down', step: 30 })
		await until(() => Math.abs(mhz() - start + 0.025) < 1e-6)
	}
})

test('EM 373x: an antenna with no reading does not hide a weak signal', async (t) => {
	const h = await run(t, 'em3732')
	clearInterval(h.fake.timer)
	h.fake.rx[0].rf = [301, 5]
	await until(() => h.values.rx1_rf_b_uv === 5 && h.values.rx1_rf_a_uv === '')
	assert.equal(h.test('rf_below', { channel: 1, level: 10 }), true)
	const { text } = h.test('channel_status', { channel: 1, labels: ['rf'], icons: [], size: 10 })
	assert.equal(text, '5 µV')
})

test('Learn offers only what can be set', async (t) => {
	const h = await run(t, 'em9046')
	h.fake.table['mainframe.channel_1.state.selectedItem'] = 'monitoring'
	await until(() => h.values.ch1_state === 'Scanning')
	assert.equal(h.actions.state.learn({ options: { channel: 1 } }), undefined)
	assert.equal(h.actions.frequency.learn({ options: { channel: 8 } }), undefined)
	assert.ok(h.actions.frequency.learn({ options: { channel: 1 } }).value > 400)
})
