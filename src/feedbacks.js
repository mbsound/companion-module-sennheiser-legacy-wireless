import { channelOption, valueOption } from './actions.js'
import { drawStatus } from './display.js'

const RED = 0xcc0000
const AMBER = 0xffaa00
const GREEN = 0x00aa00
const BLUE = 0x0066cc
const GREY = 0x444444
const BLACK = 0x000000
const WHITE = 0xffffff

/** Feedbacks that follow a meter, checked on every meter update. */
export const METER_FEEDBACKS = ['rf_below', 'channel_status']

const LABELS = {
	name: ['Name', (c, familyId, fallback) => c.name || fallback],
	frequency: ['Frequency', (c) => (c.frequencyMhz ? c.frequencyMhz.toFixed(3) : '')],
	preset: ['Bank and Channel', (c) => c.preset],
	// shortened to stay clear of the bars
	receiver: ['Receiver Type', (c) => c.receiver?.replace(/^(EM|SR) /, '').replace('IEM G2', 'IEM')],
	rf: ['RF Level', (c, familyId) => rfText(c, familyId)],
	battery: ['Battery', (c) => (c.batteryPercent == null ? '' : `Bat ${c.batteryPercent}%`)],
	alerts: ['Alerts', (c) => c.alerts?.replace('Low Battery', 'Low Batt').replaceAll(', ', '\\n')],
}
const ICONS = [
	{ id: 'rf', label: 'RF, Both Antennas' },
	{ id: 'audio', label: 'AF Level' },
	{ id: 'battery', label: 'Battery' },
	{ id: 'mute', label: 'Mute' },
]
export const STATUS_DEFAULTS = { labels: ['name', 'frequency', 'preset'], icons: ICONS.map((i) => i.id), size: 10 }

/** Antenna levels that are readings: an EM 373x value above 300 µV is not one. */
const readings = (values, familyId) =>
	(values ?? []).filter((v) => Number.isFinite(v) && !(familyId === 'em373x' && v > 300))

/** The stronger antenna, in the unit the receiver reports. */
function rfText(c, familyId) {
	const best = (values) => {
		const known = readings(values, familyId)
		return known.length ? Math.max(...known) : null
	}
	const [v, unit] =
		familyId === 'em9046' ? [best(c.rf), 'dBm'] : c.rfUv ? [best(c.rfUv), 'µV'] : [best(c.rfPercent), '%']
	return v == null ? '' : `${Math.round(v)} ${unit}`
}

const chosen = (v) => (Array.isArray(v) ? v : v ? [v] : [])

export function buildFeedbacks(module, catalog) {
	const { family, settings } = catalog
	const channel = channelOption(catalog)
	const feedbacks = {}
	// a channel's test is false while nothing is connected
	const onChannel = (id, name, style, test, extra = [], description) => {
		feedbacks[id] = {
			type: 'boolean',
			name,
			description,
			defaultStyle: style,
			options: [channel, ...extra],
			callback: ({ options }) => {
				const c = module.live ? module.status?.channels?.[Number(options.channel) - 1] : null
				return c ? Boolean(test(c, options)) : false
			},
		}
	}

	const labels = Object.entries(LABELS).filter(
		([id]) => (id !== 'receiver' || family.id === 'net1') && (id !== 'preset' || family.id !== 'em9046'),
	)
	feedbacks.channel_status = {
		type: 'advanced',
		name: 'Channel Status Display',
		description:
			family.id === 'em373x'
				? "Provide a live visual display of the channel's status: RF level on both antennas with the one in use lit, AF level, battery and mute."
				: "Provide a live visual display of the channel's status: RF level on both antennas, AF level, battery and mute.",
		affectedProperties: ['text', 'size', 'alignment', 'imageBuffer'],
		options: [
			channel,
			{
				id: 'labels',
				type: 'multidropdown',
				label: 'Label Data',
				default: STATUS_DEFAULTS.labels.filter((id) => labels.some(([l]) => l === id)),
				choices: labels.map(([id, [label]]) => ({ id, label })),
			},
			{ id: 'icons', type: 'multidropdown', label: 'Icons', default: STATUS_DEFAULTS.icons, choices: ICONS },
			{ id: 'size', type: 'number', label: 'Text Size', default: STATUS_DEFAULTS.size, min: 6, max: 20 },
		],
		callback: ({ options }) => {
			const n = Number(options.channel)
			const c = module.live ? (module.status?.channels?.[n - 1] ?? null) : null
			const lines = c
				? chosen(options.labels).map((id) => LABELS[id]?.[1](c, family.id, `${family.word} ${n}`))
				: [`${family.word} ${n}`, 'Offline']
			return {
				alignment: 'left:top',
				size: Number(options.size) || STATUS_DEFAULTS.size,
				text: lines.filter(Boolean).join('\\n'),
				...drawStatus(family.id, c, chosen(options.icons)),
			}
		},
	}

	feedbacks.connected = {
		type: 'boolean',
		name: 'Receiver Connected',
		description: 'If Companion is connected to the receiver, change the color of the button.',
		defaultStyle: { bgcolor: GREEN, color: WHITE },
		options: [],
		callback: () => module.live,
	}
	feedbacks.remote_held = {
		type: 'boolean',
		name: 'Remote Access Held by Another Computer',
		description:
			'If another computer has control of the receiver, change the color of the button. Readings stay live; changes are refused.',
		defaultStyle: { bgcolor: AMBER, color: BLACK },
		options: [],
		callback: () => {
			const d = module.live ? module.status?.device : null
			if (!d) return false
			return family.id === 'net1' ? !['Free', 'Held by this computer'].includes(d.remote) : Boolean(d.remoteHolder)
		},
	}

	onChannel(
		'muted',
		'Muted',
		{ bgcolor: RED, color: WHITE },
		(c) => c.mute,
		[],
		family.id === 'net1'
			? 'If the selected port is muted, change the color of the button. Only the EM 3532 reports this.'
			: 'If the selected channel is muted, as when it hears no transmitter, change the color of the button.',
	)
	onChannel(
		'transmitter',
		'Transmitter Present',
		{ bgcolor: GREEN, color: WHITE },
		(c) => c.txOn,
		[],
		'If the selected channel is receiving a transmitter, change the color of the button.',
	)
	if (family.id === 'net1') {
		onChannel(
			'low_rf',
			'Low RF',
			{ bgcolor: AMBER, color: BLACK },
			(c) => c.lowRf,
			[],
			'If RF on both antennas is below the squelch setting, change the color of the button.',
		)
	} else {
		const uv = family.id === 'em373x'
		onChannel(
			'rf_below',
			'RF Below a Level',
			{ bgcolor: AMBER, color: BLACK },
			(c, o) => {
				const levels = readings(uv ? c.rfUv : c.rf, family.id)
				return levels.length > 0 && Math.max(...levels) < Number(o.level)
			},
			[
				uv
					? { id: 'level', type: 'number', label: 'Level (µV)', default: 10, min: 1, max: 300 }
					: { id: 'level', type: 'number', label: 'Level (dBm)', default: -90, min: -127, max: 0 },
			],
			'If RF on the stronger antenna drops below a certain level, change the color of the button.',
		)
	}
	onChannel(
		'battery_low',
		'Low Battery',
		{ bgcolor: RED, color: WHITE },
		(c) => c.batteryLow,
		[],
		"If the selected channel's transmitter reports a low battery, change the color of the button.",
	)
	onChannel(
		'battery_below',
		'Battery at or Below',
		{ bgcolor: AMBER, color: BLACK },
		(c, o) => c.batteryPercent != null && c.batteryPercent <= Number(o.percent),
		[{ id: 'percent', type: 'number', label: 'Percent', default: 40, min: 0, max: 100, step: 5 }],
		'If the battery drops to or below a certain percentage, change the color of the button.',
	)
	onChannel(
		'af_peak',
		'AF Peak',
		{ bgcolor: RED, color: WHITE },
		(c) => c.afPeakHeld ?? c.afPeak,
		[],
		'If the audio level is peaking, change the color of the button.',
	)
	onChannel(
		'alert',
		'Any Alert',
		{ bgcolor: RED, color: WHITE },
		(c) => c.alerts,
		[],
		'If the selected channel has any warning, such as muted, low battery or AF peak, change the color of the button.',
	)
	if (family.id === 'em373x') {
		onChannel(
			'antenna',
			'Antenna in Use',
			{ bgcolor: GREEN, color: WHITE },
			(c, o) => c.antenna === o.antenna,
			[
				{
					id: 'antenna',
					type: 'dropdown',
					label: 'Antenna',
					default: 'A',
					choices: [
						{ id: 'A', label: 'A' },
						{ id: 'B', label: 'B' },
					],
				},
			],
			'If the receiver is using the chosen antenna, change the color of the button.',
		)
	}

	for (const s of settings) {
		if (s.value.type === 'string') continue
		const perChannel = s.scope === 'channel'
		const number = s.value.type === 'number'
		feedbacks[`is_${s.actionId}`] = {
			type: 'boolean',
			name: `${s.name} Is`,
			description: `If ${perChannel ? "the selected channel's" : "the receiver's"} ${s.label} setting matches the chosen value, change the color of the button.`,
			defaultStyle: { bgcolor: s.id === 'lock' ? GREY : BLUE, color: WHITE },
			options: [...(perChannel ? [channel] : []), valueOption(s)],
			callback: ({ options }) => {
				if (!module.live || !module.status) return false
				const v = s.read(module.status, Number(options.channel ?? 1) - 1)
				return number ? Math.abs(Number(v) - Number(options.value)) < 0.0005 : v !== '' && v === options.value
			},
		}
	}
	return feedbacks
}
