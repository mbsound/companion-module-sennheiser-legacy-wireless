// Variables: every setting's value, and the readings each kind of receiver gives
// in the units it gives them.

const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : '')
const uv = (v) => (Number.isFinite(v) && v <= 300 ? v : '')

const COMMON = [
	['muted', 'Muted', (c) => Boolean(c.mute)],
	['transmitter', 'Transmitter Present', (c) => Boolean(c.txOn)],
	['battery', 'Battery (%)', (c) => c.batteryPercent ?? ''],
	['battery_low', 'Low Battery', (c) => Boolean(c.batteryLow)],
	['alerts', 'Alerts', (c) => c.alerts ?? ''],
]
const PEAK = ['af_peak', 'AF Peak', (c) => Boolean(c.afPeakHeld ?? c.afPeak)]

/** [id, name, read(channel), is a meter] per family; NET 1 rows also say which types have them. */
const READINGS = {
	em373x: [
		['preset', 'Bank and Channel', (c) => c.preset ?? ''],
		...COMMON,
		PEAK,
		['antenna', 'Antenna in Use', (c) => c.antenna ?? ''],
		['rf_a_uv', 'RF A (µV)', (c) => uv(c.rfUv?.[0]), true],
		['rf_b_uv', 'RF B (µV)', (c) => uv(c.rfUv?.[1]), true],
		['rf_a_dbm', 'RF A (dBm)', (c) => round(c.rf?.[0]), true],
		['rf_b_dbm', 'RF B (dBm)', (c) => round(c.rf?.[1]), true],
		['rf_a_percent', 'RF A (% of Meter)', (c) => c.rfBar?.[0] ?? '', true],
		['rf_b_percent', 'RF B (% of Meter)', (c) => c.rfBar?.[1] ?? '', true],
		['deviation', 'Deviation (%)', (c) => c.deviation ?? '', true],
	],
	em9046: [
		...COMMON,
		PEAK,
		['receiver_fitted', 'Receiver Module Fitted', (c) => Boolean(c.fitted)],
		['rf_a_dbm', 'RF A (dBm)', (c) => round(c.rf?.[0]), true],
		['rf_b_dbm', 'RF B (dBm)', (c) => round(c.rf?.[1]), true],
		['af_db', 'AF (dB)', (c) => round(c.af), true],
		['quality', 'Quality (%)', (c) => c.quality ?? '', true],
		['diversity', 'Antenna Quality', (c) => c.diversity ?? '', true],
		['battery_lifetime', 'Battery Lifetime', (c) => c.batteryLifetime ?? ''],
		['af_source', 'AF Source', (c) => c.afSource ?? ''],
		['command_switch', 'Command Switch', (c) => c.commandSwitch ?? ''],
		['rf_mode_active', 'RF Mode in Use', (c) => c.rfModeActive ?? ''],
		['encryption_active', 'Encryption in Use', (c) => c.encryptionActive ?? ''],
	],
	net1: [
		['preset', 'Bank and Channel', (c) => c.preset ?? ''],
		...COMMON,
		PEAK,
		['low_rf', 'Low RF', (c) => Boolean(c.lowRf), false, (t) => t !== 'SR 300 IEM G2'],
		['rf_a_uv', 'RF A (µV)', (c) => round(c.rfUv?.[0]), true, (t) => t === 'EM 3532'],
		['rf_b_uv', 'RF B (µV)', (c) => round(c.rfUv?.[1]), true, (t) => t === 'EM 3532'],
		['rf_a_percent', 'RF A (% of Meter)', (c) => round(c.rfPercent?.[0]), true, (t) => /^EM \d+ G2$/.test(t)],
		['rf_b_percent', 'RF B (% of Meter)', (c) => round(c.rfPercent?.[1]), true, (t) => /^EM \d+ G2$/.test(t)],
		['af_percent', 'AF (% of Meter)', (c) => round(c.afPercent), true],
	],
}

/** What a receiver is set to or fitted with, as opposed to what it is receiving. */
const LASTING = ['preset', 'receiver_fitted']

/** Every variable: { id, name, meter, reading (blank while off line), read(status) }. */
export function buildVariables(catalog) {
	const { family, channels, settings } = catalog
	const out = new Map()
	const add = (id, name, read, meter = false, reading = false) => {
		if (!out.has(id)) out.set(id, { id, name, meter, reading, reads: [] })
		out.get(id).reads.push(read)
	}
	for (const s of settings) {
		const text = (v) => (s.value.type === 'number' ? (v ? Number(v).toFixed(3) : '') : (v ?? ''))
		if (s.scope === 'device') {
			add(s.variableId, s.label, (st) => text(s.read(st)))
			continue
		}
		for (const ch of channels) {
			if (!s.known(ch)) continue
			add(`${ch.id}_${s.variableId}`, `${ch.label}: ${s.label}`, (st) => text(s.read(st, ch.n - 1)))
		}
	}
	for (const ch of channels) {
		// a NET 1 port with no receiver that reports has nothing to read
		if (family.id === 'net1' && !settings.some((s) => s.id === 'frequency' && s.known(ch))) continue
		for (const [id, name, read, meter, has] of READINGS[family.id]) {
			if (has && !has(ch.type)) continue
			add(
				`${ch.id}_${id}`,
				`${ch.label}: ${name}`,
				(st) => read(st.channels?.[ch.n - 1] ?? {}),
				Boolean(meter),
				!LASTING.includes(id),
			)
		}
	}
	return [...out.values()].map(({ reads, ...v }) => ({
		...v,
		// settings of several types behind one name: the one the receiver on the port has
		read: (st) => reads.map((r) => r(st)).find((x) => x !== '') ?? '',
	}))
}
