import { isToggle } from './catalog.js'

const TOGGLE = 'Toggle'

/** Where a frequency that is in none of the receiver's banks ends up. */
const STORES = {
	em373x:
		'A frequency that is in none of the banks is stored in the user bank, on its current channel or else on U.01.',
	net1: 'A frequency that is in none of the banks is stored: in the user bank of an ew G2, or over the current channel of an EM 3532.',
}

export const channelOption = ({ family, channels }) => ({
	id: 'channel',
	type: 'dropdown',
	label: family.word,
	default: 1,
	choices: channels.map((c) => ({ id: c.n, label: c.label })),
})

/** The field a setting's value is chosen with. */
export function valueOption(s, { toggle = false } = {}) {
	if (s.value.type === 'enum') {
		// "Scanning" is a state a channel can be seen in, not one it can be put in
		const values = toggle ? s.value.options.filter((v) => v !== 'Scanning') : s.value.options
		const choices = values.map((v) => ({ id: v, label: v }))
		if (toggle && isToggle(s.value.options)) choices.push({ id: TOGGLE, label: TOGGLE })
		return {
			id: 'value',
			type: 'dropdown',
			label: s.label,
			default: choices[0]?.id ?? '',
			choices,
			minChoicesForSearch: 12,
		}
	}
	if (s.value.type === 'number') {
		return {
			id: 'value',
			type: 'number',
			label: `${s.label}${s.value.unit ? ` (${s.value.unit})` : ''}`,
			default: s.value.min,
			min: s.value.min,
			max: s.value.max,
			step: s.value.step,
		}
	}
	return {
		id: 'value',
		type: 'textinput',
		label: `${s.label}${s.value.maxLength ? ` (up to ${s.value.maxLength} characters)` : ''}`,
		default: '',
		useVariables: true,
	}
}

const current = (s, status, ch) => (status ? s.read(status, ch - 1) : undefined)

export function buildActions(module, catalog) {
	const { family, settings } = catalog
	const channel = channelOption(catalog)
	const actions = {}

	for (const s of settings) {
		if (!s.write) continue
		const perChannel = s.scope === 'channel'
		const field = valueOption(s, { toggle: true })
		// what is read back may be something that cannot be set: a state, or no frequency at all
		const settable = (v) =>
			field.type === 'dropdown'
				? field.choices.some((c) => c.id === v)
				: field.type !== 'number' || (v >= field.min && v <= field.max)
		actions[s.actionId] = {
			name: `Set ${s.name}`,
			description: s.id === 'frequency' ? STORES[family.id] : undefined,
			options: [...(perChannel ? [channel] : []), field],
			callback: async ({ options }) => {
				const ch = perChannel ? Number(options.channel) : 0
				await module.session.change(async (unit) => {
					// the table is rebuilt for each connection: its choices are the receiver's own
					const live = module.liveSetting(s.id)
					let { value } = options
					if (value === TOGGLE) value = current(live, unit.intended ?? unit.status, ch) === 'On' ? 'Off' : 'On'
					await live.write(unit, value, ch)
				})
			},
			learn: ({ options }) => {
				const value = current(s, module.status, Number(options.channel ?? 1))
				return value === undefined || value === '' || !settable(value) ? undefined : { value }
			},
		}
	}

	actions.frequency_step = {
		name: 'Step Frequency',
		description: ['Tunes up or down from where the receiver is now.', STORES[family.id]].filter(Boolean).join(' '),
		options: [
			channel,
			{
				id: 'direction',
				type: 'dropdown',
				label: 'Direction',
				default: 'up',
				choices: [
					{ id: 'up', label: 'Up' },
					{ id: 'down', label: 'Down' },
				],
			},
			{ id: 'step', type: 'number', label: 'Step (kHz)', default: 25, min: 5, max: 100000, step: 5 },
		],
		callback: async ({ options }) => {
			const ch = Number(options.channel)
			await module.session.change(async (unit) => {
				const live = module.liveSetting('frequency')
				const mhz = live.read(unit.status, ch - 1)
				if (!mhz) throw new Error(`${family.word} ${ch} has no frequency to step from`)
				// a step between two of the receiver's own goes to the next one
				const grid = unit.status.channels[ch - 1]?.stepKhz || 25
				const by = Math.ceil(Number(options.step) / grid) * grid * (options.direction === 'down' ? -1 : 1)
				await live.write(unit, Math.round(mhz * 1000 + by) / 1000, ch)
			})
		},
	}
	actions.channel_step = {
		name: family.id === 'em9046' ? 'Next / Previous Preset' : 'Next / Previous Channel',
		description:
			family.id === 'em9046'
				? 'Moves through the preset list, wrapping at its ends'
				: 'Moves through the usable channels of the current bank, wrapping at its ends',
		options: [
			channel,
			{
				id: 'direction',
				type: 'dropdown',
				label: 'Direction',
				default: 'next',
				choices: [
					{ id: 'next', label: 'Next' },
					{ id: 'previous', label: 'Previous' },
				],
			},
		],
		callback: async ({ options }) => {
			await module.session.change((unit) =>
				family.stepChannel(unit, Number(options.channel), options.direction === 'previous' ? -1 : 1),
			)
		},
	}
	if (family.id === 'em373x') {
		const frequency = settings.find((s) => s.id === 'frequency')
		actions.user_channel = {
			name: 'Store User Bank Frequency',
			description: 'Stores a frequency in the user bank "U" without selecting it',
			options: [
				channel,
				{
					id: 'position',
					type: 'dropdown',
					label: 'User Bank Channel',
					default: 1,
					choices: Array.from({ length: 60 }, (_, i) => ({ id: i + 1, label: `U.${String(i + 1).padStart(2, '0')}` })),
				},
				valueOption(frequency),
			],
			callback: async ({ options }) => {
				await module.session.change((unit) =>
					module
						.liveSetting(`userChannel${Number(options.position)}`)
						.write(unit, options.value, Number(options.channel)),
				)
			},
		}
		actions.identify = {
			name: 'Identify',
			description: 'Makes the receiver show itself, once it has announced that it can',
			options: [channel],
			callback: async ({ options }) => {
				await module.session.change((unit) => unit.identify(Number(options.channel) - 1))
			},
		}
	}
	return actions
}
