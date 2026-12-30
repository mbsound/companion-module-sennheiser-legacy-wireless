import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host, simulated, until, wait } from './helpers.js'
import { MODELS, stepIn } from '../src/families.js'
import { configFields, hostOf } from '../src/config.js'
import { typesLabel } from '../src/catalog.js'

const validOption = (field, value) => {
	const offered = (v) => field.choices.some((c) => c.id === v)
	if (field.type === 'dropdown') return offered(value)
	if (field.type === 'multidropdown') return Array.isArray(value) && value.every(offered)
	if (field.type === 'number') return typeof value === 'number' && value >= field.min && value <= field.max
	return typeof value === 'string'
}

for (const model of Object.keys(MODELS)) {
	test(`${model}: definitions are complete, and every preset uses them correctly`, async () => {
		const h = await simulated(model)
		try {
			await until(
				() => Object.keys(h.values).length === Object.keys(h.definitions).length,
				5000,
				'every variable to have a value',
			)
			for (const [kind, defs] of [
				['action', h.actions],
				['feedback', h.feedbacks],
			]) {
				const names = Object.values(defs).map((d) => d.name)
				assert.equal(
					new Set(names).size,
					names.length,
					`two ${kind}s share a name: ${names.filter((n, i) => names.indexOf(n) !== i)}`,
				)
				for (const [id, d] of Object.entries(defs)) {
					assert.match(id, /^[a-z0-9_]+$/)
					for (const o of d.options) {
						assert.ok(o.label, `${id}.${o.id} has no label`)
						if (o.type === 'dropdown')
							assert.ok(o.choices.length && validOption(o, o.default), `${id}.${o.id} has no valid default`)
					}
				}
			}
			const check = (def, options, where) => {
				assert.ok(def, `${where} is not defined`)
				assert.deepEqual(Object.keys(options).sort(), def.options.map((o) => o.id).sort(), where)
				for (const o of def.options) assert.ok(validOption(o, options[o.id]), `${where}: ${o.id} = ${options[o.id]}`)
			}
			const used = h.structure.flatMap((s) => s.definitions)
			assert.deepEqual([...used].sort(), Object.keys(h.presets).sort())
			for (const [id, p] of Object.entries(h.presets)) {
				for (const a of p.steps[0].down) check(h.actions[a.actionId], a.options, `${id} action ${a.actionId}`)
				for (const f of p.feedbacks) check(h.feedbacks[f.feedbackId], f.options, `${id} feedback ${f.feedbackId}`)
				for (const [, v] of p.style.text.matchAll(/\$\(mics:([^)]+)\)/g))
					assert.ok(h.definitions[v], `${id} shows ${v}, which is not a variable`)
			}
			// each feedback answers for the first channel without failing
			for (const [id, d] of Object.entries(h.feedbacks)) {
				assert.match(d.description ?? '', /\.$/, `${id} has no description`)
				const got = d.callback({ options: Object.fromEntries(d.options.map((o) => [o.id, o.default])) })
				if (d.type === 'boolean') assert.equal(typeof got, 'boolean', id)
				else assert.ok(got.text && got.imageBuffer, id)
			}
		} finally {
			await h.module.destroy()
		}
	})

	test(`${model}: every drop-down setting takes each of its values, and shows it`, async () => {
		const h = await simulated(model)
		try {
			for (const s of h.module.catalog.settings) {
				if (!s.write || s.value.type !== 'enum' || ['channel', 'em3532Channel', 'preset'].includes(s.id)) continue
				const ch = s.scope === 'channel' ? h.module.catalog.channels.find((c) => s.known(c)) : null
				if (s.scope === 'channel' && !ch) continue
				const at = ch ? { channel: ch.n } : {}
				const choices = h.actions[s.actionId].options.find((o) => o.id === 'value').choices.map((c) => c.id)
				// long lists: the ends are enough
				const values = choices.filter((v) => v !== 'Toggle')
				for (const value of values.length > 4 ? [values[0], values.at(-1)] : values) {
					try {
						await h.act(s.actionId, { ...at, value })
					} catch (err) {
						assert.match(
							err.message,
							/holds no usable|has no channel|is blocked/,
							`${s.actionId} = ${value}: ${err.message}`,
						)
						continue
					}
					// a transmitter shows its own value until it next syncs
					if (s.group === 'txSync' && model === 'net1') continue
					await until(() => h.test(`is_${s.actionId}`, { ...at, value }), 4000, `${s.actionId} = ${value}`)
				}
			}
		} finally {
			await h.module.destroy()
		}
	})
}

test('EM 3732: actions change the receiver; variables and feedbacks follow', async () => {
	const h = await simulated('em3732')
	const { fake } = h
	try {
		await h.act('channel_name', { channel: 2, value: 'vox' })
		assert.equal(fake.rx[1].name, 'VOX')
		await until(() => h.values.rx2_name === 'VOX', 3000, 'the name')
		await h.act('frequency', { channel: 1, value: 531.1 })
		await until(() => h.values.rx1_frequency === '531.100', 3000, 'the frequency')
		await h.act('frequency_step', { channel: 1, direction: 'up', step: 25 })
		assert.equal(fake.rx[0].frequencyKhz, 531_125)
		await h.act('frequency_step', { channel: 1, direction: 'down', step: 50 })
		assert.equal(fake.rx[0].frequencyKhz, 531_075)
		await h.act('lock', { channel: 1, value: 'Toggle' })
		assert.equal(fake.rx[0].lock, 1)
		await h.act('lock', { channel: 1, value: 'Toggle' })
		assert.equal(fake.rx[0].lock, 0)
		await h.act('bank', { channel: 1, value: '2' })
		await h.act('channel', { channel: 1, value: '20' })
		await h.act('channel_step', { channel: 1, direction: 'next' })
		assert.equal(fake.rx[0].channel, 1) // the bank holds 20: it wraps
		await h.act('channel_step', { channel: 1, direction: 'previous' })
		assert.equal(fake.rx[0].channel, 20)
		await h.act('user_channel', { channel: 2, position: 7, value: 540.5 })
		assert.equal(fake.rx[1].userBank[6], 540_500)
		await h.act('identify', { channel: 2 })
		assert.deepEqual(fake.identified, [1])
		assert.deepEqual(h.actions.display.learn({ options: { channel: 1 } }), { value: 'Name' })

		clearInterval(fake.timer)
		Object.assign(fake.rx[0], { rf: [8, 4], mute: 0, battery: 1, af: 15 })
		await until(() => h.values.rx1_rf_a_uv === 8 && h.values.rx1_rf_b_uv === 4, 3000, 'RF')
		assert.equal(h.values.rx1_deviation, 15)
		assert.equal(h.values.rx1_antenna, 'A')
		assert.ok(h.test('rf_below', { channel: 1, level: 10 }))
		assert.ok(!h.test('rf_below', { channel: 1, level: 8 }))
		assert.ok(h.test('battery_low', { channel: 1 }))
		assert.ok(h.test('alert', { channel: 1 }))
		assert.ok(h.test('antenna', { channel: 1, antenna: 'A' }))
		assert.ok(!h.test('antenna', { channel: 1, antenna: 'B' }))
		assert.ok(h.test('transmitter', { channel: 1 }))
		fake.rx[0].mute = 1
		await until(() => h.test('muted', { channel: 1 }), 3000, 'mute')
		assert.equal(h.values.rx1_muted, true)
		assert.ok(!h.test('transmitter', { channel: 1 }))
	} finally {
		await h.module.destroy()
	}
})

test('a refused or impossible change says why', async () => {
	const h = await simulated('em3732')
	try {
		await assert.rejects(h.act('channel_name', { channel: 1, value: 'TOO LONG A NAME' }), /at most 6 characters/)
		await assert.rejects(h.act('squelch', { channel: 1, value: '99 µV' }), /must be one of/)
		h.fake.remote = 1
		h.fake.remoteIp = ((192 << 24) | (0 << 16) | (2 << 8) | 9) >>> 0
		await until(() => h.test('remote_held'), 8000, 'remote access elsewhere')
		await assert.rejects(h.act('lock', { channel: 1, value: 'On' }), /another computer \(192\.0\.2\.9\)/)
		assert.equal(h.fake.rx[0].lock, 0)
	} finally {
		await h.module.destroy()
	}
	assert.equal(h.fake.remote, 1) // and it is not given up for them
})

test('meters reach Companion no faster than asked, and a short AF peak is not lost', async () => {
	const h = await simulated('net1', { interval: 500 })
	try {
		await wait(600)
		const before = h.updates
		await wait(2000)
		const rate = h.updates - before
		assert.ok(rate >= 2 && rate <= 5, `${rate} updates in 2 s`)
	} finally {
		await h.module.destroy()
	}
	const e = await simulated('em3732', { interval: 100 })
	try {
		const s = structuredClone(e.module.latest)
		s.channels[1].afPeak = true
		e.module.onStatus(s)
		s.channels[1] = { ...s.channels[1], afPeak: false }
		e.module.onStatus(s)
		await until(() => e.test('af_peak', { channel: 2 }), 1000, 'the peak')
	} finally {
		await e.module.destroy()
	}
})

test('a receiver that goes away shows disconnected, keeps names, drops readings, and comes back', async () => {
	const h = await simulated('em3731')
	const { stop } = h.module.session.rig
	try {
		await until(() => h.values.rx1_rf_a_uv > 0, 3000, 'RF')
		const { fake } = h
		// keep the simulator across the outage
		h.module.session.rig.stop = async () => {}
		fake.silent = true
		await until(() => h.status === 'disconnected', 12_000, 'the loss')
		assert.match(h.message, /no status/)
		assert.equal(h.values.status, 'Not connected')
		assert.equal(h.values.rx1_rf_a_uv, '')
		assert.equal(h.values.rx1_name, 'MIC 1')
		assert.ok(!h.test('connected'))
		assert.ok(!h.test('transmitter', { channel: 1 }))
		await assert.rejects(h.act('lock', { channel: 1, value: 'On' }), /not connected; nothing was changed/)
		await until(() => h.status === 'ok', 12_000, 'the return')
		assert.ok(h.test('connected'))
	} finally {
		await h.module.destroy()
		await stop()
	}
})

test('EM 9046: presets, device settings and what is remembered for next time', async () => {
	const h = await simulated('em9046')
	try {
		await h.act('channel_step', { channel: 3, direction: 'next' })
		assert.equal(h.fake.table['mainframe.channel_3.presets.presetlist.index'], 1)
		await until(() => h.values.ch3_preset_name === '1.02', 4000, 'the preset')
		await assert.rejects(h.act('frequency', { channel: 8, value: 600 }), /no receiver module/)
		assert.equal(h.values.ch8_receiver_fitted, false)
		assert.ok('word_clock' in h.actions)
		const data = MODELS.em9046.family.remember(h.module.unit)
		// offline, with that data, the same choices are offered
		const { buildCatalog } = await import('../src/catalog.js')
		const again = buildCatalog(
			'em9046',
			MODELS.em9046.family.outline({ model: 'em9046', remembered: JSON.parse(JSON.stringify(data)) }),
		)
		const choices = (c) => c.settings.filter((s) => s.scope === 'channel').map((s) => [s.id, s.value])
		assert.deepEqual(choices(again), choices(h.module.catalog))
	} finally {
		await h.module.destroy()
	}
})

test('NET 1: ports follow the receivers in them, and stepping works for each type', async () => {
	const h = await simulated('net1')
	try {
		await until(() => h.values.port3_name === 'G2 3', 5000, 'names')
		assert.equal(h.values.port1_receiver, 'EM 3532')
		assert.ok('port1_rf_a_uv' in h.definitions && !('port1_rf_a_percent' in h.definitions))
		assert.ok('port3_rf_a_percent' in h.definitions && !('port3_rf_a_uv' in h.definitions))
		// an empty port, and one whose receiver reports nothing, only say what they hold
		for (const p of ['port7_', 'port10_'])
			assert.deepEqual(
				Object.keys(h.definitions).filter((v) => v.startsWith(p)),
				[`${p}receiver`],
			)
		await h.act('channel_step', { channel: 4, direction: 'next' })
		await until(() => h.values.port4_preset === '1.02', 4000, 'the G2 channel')
		await h.act('channel_step', { channel: 1, direction: 'next' })
		await until(() => h.values.port1_channel === '2', 4000, 'the EM 3532 channel')
		await assert.rejects(
			h.act('sensitivity', { channel: 1, value: '0 dB' }),
			/does not hold a receiver with this setting/,
		)
		await h.act('channel_name', { channel: 1, value: 'LEAD' })
		assert.deepEqual(Object.values(h.saved.names.em3532Names), ['LEAD'])
		// a receiver taken out: its port goes from the definitions
		h.fake.receivers.delete(5)
		await until(() => !('port5_name' in h.definitions), 4000, 'the empty port')
	} finally {
		await h.module.destroy()
	}
})

test('an incomplete configuration says what is missing, and offers the actions anyway', async () => {
	const h = host()
	await h.module.init({ model: 'em3732' })
	assert.equal(h.status, 'bad_config')
	assert.match(h.message, /IP address/)
	assert.ok('display' in h.actions && 'is_display' in h.feedbacks)
	assert.equal(h.test('connected'), false)
	await h.module.configUpdated({ model: 'em3732', host: 'nonsense' })
	assert.match(h.message, /"nonsense" is not an IP address/)
	await h.module.destroy()
})

test('changing the configuration changes the receiver, and closes the old session', async () => {
	const h = await simulated('em3731')
	const old = h.module.session
	await h.module.configUpdated({ model: 'em3732com', simulate: true, interval: 100 })
	await until(() => h.status === 'ok' && 'command' in h.actions, 8000, 'the new model')
	assert.ok(old.closed)
	assert.ok('rx2_command_status_af' in h.definitions)
	await h.module.destroy()
})

test('configuration helpers', () => {
	assert.equal(hostOf({ model: 'em3732', bonjour_host: '192.0.2.4:8137', host: '192.0.2.9' }), '192.0.2.4')
	assert.equal(hostOf({ model: 'em3732', host: ' 192.0.2.9 ' }), '192.0.2.9')
	assert.equal(hostOf({ model: 'net1', net1_host: '192.0.2.7', host: '192.0.2.9' }), '192.0.2.7')
	const f = configFields([{ host: '192.0.2.7', name: 'Stage' }]).find((x) => x.id === 'net1_host')
	assert.deepEqual(f.choices.at(-1), { id: '192.0.2.7', label: '192.0.2.7 (Stage)' })
	assert.equal(stepIn([1, 2, 3], 3, 1), 1)
	assert.equal(stepIn([1, 2, 3], 9, -1), 3)
	assert.equal(stepIn([], 1, 1), null)
	assert.equal(typesLabel(['EM 300 G2', 'EM 500 G2', 'EM 550 G2', 'SR 300 IEM G2']), 'EM 300/500/550 G2, SR 300 IEM G2')
})
