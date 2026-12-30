import { STATUS_DEFAULTS } from './feedbacks.js'

const WHITE = 0xffffff
const BLACK = 0x000000
const RED = 0xcc0000
const AMBER = 0xffaa00
const GREEN = 0x008800
const BLUE = 0x0066cc

export function buildPresets(label, catalog, variables) {
	const { family, channels, settings } = catalog
	const presets = {}
	const structure = []
	const has = new Set(variables.map((v) => v.id))
	const v = (id) => `$(${label}:${id})`
	const button = (id, name, text, { actions = [], feedbacks = [], size = 'auto', bgcolor = BLACK } = {}) => {
		presets[id] = {
			type: 'simple',
			name,
			style: { text, size, color: WHITE, bgcolor },
			steps: [{ down: actions, up: [] }],
			feedbacks,
		}
		return id
	}

	const general = [
		button('connected', 'Connection', `${catalog.model.name}\\nOffline`, {
			feedbacks: [
				{
					feedbackId: 'connected',
					options: {},
					style: { bgcolor: GREEN, color: WHITE, text: `${catalog.model.name}\\nOnline` },
				},
				{
					feedbackId: 'remote_held',
					options: {},
					style: { bgcolor: AMBER, color: BLACK, text: 'Remote\\nHeld\\nElsewhere' },
				},
			],
		}),
	]
	structure.push({ id: 'general', name: 'General', definitions: general })

	for (const ch of channels) {
		if (!has.has(`${ch.id}_frequency`)) continue
		const on = { channel: ch.n }
		const p = `${ch.id}_`
		const refs = []
		const title = has.has(`${p}name`) ? v(`${p}name`) : ch.label
		refs.push(
			button(`${p}display`, `${ch.label}: Channel Status Display`, '', {
				feedbacks: [
					{
						feedbackId: 'channel_status',
						options: {
							...on,
							labels: STATUS_DEFAULTS.labels.filter((id) => id !== 'preset' || family.id !== 'em9046'),
							icons: STATUS_DEFAULTS.icons,
							size: STATUS_DEFAULTS.size,
						},
					},
				],
			}),
		)
		refs.push(
			button(`${p}status`, `${ch.label}: Name, Frequency and Alerts`, `${title}\\n${v(`${p}frequency`)}`, {
				feedbacks: [
					{ feedbackId: 'transmitter', options: on, style: { bgcolor: GREEN, color: WHITE } },
					...(family.id === 'net1'
						? [{ feedbackId: 'low_rf', options: on, style: { bgcolor: AMBER, color: BLACK } }]
						: []),
					{ feedbackId: 'muted', options: on, style: { bgcolor: 0x333333, color: WHITE } },
					{ feedbackId: 'battery_low', options: on, style: { bgcolor: RED, color: WHITE } },
				],
			}),
		)
		if (has.has(`${p}battery`) && ch.type !== 'SR 300 IEM G2') {
			refs.push(
				button(`${p}battery`, `${ch.label}: Battery`, `${title}\\nBatt\\n${v(`${p}battery`)}%`, {
					feedbacks: [
						{ feedbackId: 'battery_below', options: { ...on, percent: 40 }, style: { bgcolor: AMBER, color: BLACK } },
						{ feedbackId: 'battery_low', options: on, style: { bgcolor: RED, color: WHITE } },
					],
				}),
			)
		}
		const unit = [
			['_uv', 'µV'],
			['_dbm', 'dBm'],
			['_percent', '%'],
		].find(([s]) => has.has(`${p}rf_a${s}`))
		if (unit) {
			refs.push(
				button(
					`${p}rf`,
					`${ch.label}: RF`,
					`${title}\\nA ${v(`${p}rf_a${unit[0]}`)}\\nB ${v(`${p}rf_b${unit[0]}`)} ${unit[1]}`,
					{ feedbacks: [{ feedbackId: 'af_peak', options: on, style: { bgcolor: RED, color: WHITE } }] },
				),
			)
		}
		if (family.id === 'em373x') {
			for (const antenna of ['A', 'B'])
				refs.push(
					button(`${p}antenna_${antenna.toLowerCase()}`, `${ch.label}: Antenna ${antenna}`, `Ant\\n${antenna}`, {
						feedbacks: [
							{ feedbackId: 'antenna', options: { ...on, antenna }, style: { bgcolor: GREEN, color: WHITE } },
						],
					}),
				)
		}
		for (const [direction, sign] of [
			['up', '+'],
			['down', '−'],
		]) {
			refs.push(
				button(
					`${p}frequency_${direction}`,
					`${ch.label}: Frequency ${direction === 'up' ? 'Up' : 'Down'} 25 kHz`,
					`${sign}25 kHz\\n${v(`${p}frequency`)}`,
					{ actions: [{ actionId: 'frequency_step', options: { ...on, direction, step: 25 } }] },
				),
			)
		}
		const shown = has.has(`${p}preset_name`) ? v(`${p}preset_name`) : v(`${p}preset`)
		for (const direction of ['next', 'previous']) {
			refs.push(
				button(
					`${p}channel_${direction}`,
					`${ch.label}: ${direction === 'next' ? 'Next' : 'Previous'} ${family.id === 'em9046' ? 'Preset' : 'Channel'}`,
					`${direction === 'next' ? 'Next' : 'Prev'}\\n${shown}`,
					{ actions: [{ actionId: 'channel_step', options: { ...on, direction } }] },
				),
			)
		}
		if (family.id === 'em373x')
			refs.push(
				button(`${p}identify`, `${ch.label}: Identify`, `Identify\\n${title}`, {
					actions: [{ actionId: 'identify', options: on }],
				}),
			)
		for (const s of settings) {
			if (s.scope !== 'channel' || !s.write || !s.known(ch) || s.value.type !== 'enum') continue
			const { options } = s.value
			if (options.length !== 2 || options[0] !== 'Off') continue
			refs.push(
				button(
					`${p}${s.actionId}_toggle`,
					`${ch.label}: ${s.label} On/Off`,
					`${s.label}\\n${v(`${p}${s.variableId}`)}`,
					{
						actions: [{ actionId: s.actionId, options: { ...on, value: 'Toggle' } }],
						feedbacks: [
							{
								feedbackId: `is_${s.actionId}`,
								options: { ...on, value: 'On' },
								style: { bgcolor: BLUE, color: WHITE },
							},
						],
					},
				),
			)
		}
		structure.push({ id: ch.id, name: ch.label, definitions: refs })
	}
	return { structure, presets }
}
