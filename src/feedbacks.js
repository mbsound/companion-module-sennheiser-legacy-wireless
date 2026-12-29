import { channelOption, valueOption } from './actions.js'

const RED = 0xcc0000
const AMBER = 0xffaa00
const GREEN = 0x00aa00
const BLUE = 0x0066cc
const GREY = 0x444444
const BLACK = 0x000000
const WHITE = 0xffffff

/** Feedbacks that follow a meter, checked on every meter update. */
export const METER_FEEDBACKS = ['rf_below']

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

	feedbacks.connected = {
		type: 'boolean',
		name: 'Receiver Connected',
		defaultStyle: { bgcolor: GREEN, color: WHITE },
		options: [],
		callback: () => module.live,
	}
	feedbacks.remote_held = {
		type: 'boolean',
		name: 'Remote Access Held by Another Computer',
		description: 'Changes are refused while another computer holds it',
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
			? 'EM 3532 only: the other receiver types do not report it'
			: 'The receiver is muted, as when it hears no transmitter',
	)
	onChannel('transmitter', 'Transmitter Present', { bgcolor: GREEN, color: WHITE }, (c) => c.txOn)
	if (family.id === 'net1') {
		onChannel(
			'low_rf',
			'Low RF',
			{ bgcolor: AMBER, color: BLACK },
			(c) => c.lowRf,
			[],
			'Both antennas are below the squelch the receiver is set to',
		)
	} else {
		const uv = family.id === 'em373x'
		onChannel(
			'rf_below',
			'RF Below a Level',
			{ bgcolor: AMBER, color: BLACK },
			(c, o) => {
				const levels = (uv ? c.rfUv : c.rf)?.filter((v) => Number.isFinite(v)) ?? []
				return levels.length > 0 && Math.max(...levels) < Number(o.level)
			},
			[
				uv
					? { id: 'level', type: 'number', label: 'Level (µV)', default: 10, min: 1, max: 300 }
					: { id: 'level', type: 'number', label: 'Level (dBm)', default: -90, min: -127, max: 0 },
			],
			'The stronger antenna is below the level',
		)
	}
	onChannel(
		'battery_low',
		'Low Battery',
		{ bgcolor: RED, color: WHITE },
		(c) => c.batteryLow,
		[],
		"The transmitter's own low-battery warning",
	)
	onChannel(
		'battery_below',
		'Battery at or Below',
		{ bgcolor: AMBER, color: BLACK },
		(c, o) => c.batteryPercent != null && c.batteryPercent <= Number(o.percent),
		[{ id: 'percent', type: 'number', label: 'Percent', default: 40, min: 0, max: 100, step: 5 }],
	)
	onChannel('af_peak', 'AF Peak', { bgcolor: RED, color: WHITE }, (c) => c.afPeakHeld ?? c.afPeak)
	onChannel(
		'alert',
		'Any Alert',
		{ bgcolor: RED, color: WHITE },
		(c) => c.alerts,
		[],
		'Muted, low battery, AF peak or anything else the receiver warns of',
	)
	if (family.id === 'em373x') {
		onChannel('antenna', 'Antenna in Use', { bgcolor: GREEN, color: WHITE }, (c, o) => c.antenna === o.antenna, [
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
		])
	}

	for (const s of settings) {
		if (s.value.type === 'string') continue
		const perChannel = s.scope === 'channel'
		const number = s.value.type === 'number'
		feedbacks[`is_${s.actionId}`] = {
			type: 'boolean',
			name: `${s.name} Is`,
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
