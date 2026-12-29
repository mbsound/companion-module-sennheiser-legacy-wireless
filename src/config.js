import { Regex } from '@companion-module/base'
import { MODELS } from './families.js'

export const DEFAULT_INTERVAL_MS = 250

export function configFields(heardNet1 = []) {
	const net1 = `$(options:model) == 'net1'`
	return [
		{
			type: 'dropdown',
			id: 'model',
			label: 'Receiver',
			width: 6,
			default: 'em3732',
			choices: Object.values(MODELS).map((m) => ({ id: m.id, label: m.name })),
			tooltip: 'A "-II" is added as the model without it',
		},
		{ type: 'checkbox', id: 'simulate', label: 'Simulate (no hardware)', width: 6, default: false },
		{
			type: 'bonjour-device',
			id: 'bonjour_host',
			label: 'Found on the Network',
			width: 6,
			isVisibleExpression: `!$(options:simulate) && !(${net1})`,
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'IP Address',
			width: 6,
			default: '',
			regex: Regex.IP,
			isVisibleExpression: `!$(options:simulate) && !(${net1}) && !$(options:bonjour_host)`,
		},
		{
			type: 'dropdown',
			id: 'net1_host',
			label: 'NET 1 (choose one that was heard, or type its IP address)',
			width: 6,
			default: '',
			allowCustom: true,
			choices: [
				{ id: '', label: heardNet1.length ? 'Choose a NET 1' : 'None heard yet' },
				...heardNet1.map(({ host, name }) => ({ id: host, label: name ? `${host} (${name})` : host })),
			],
			isVisibleExpression: `!$(options:simulate) && ${net1}`,
		},
		{
			type: 'number',
			id: 'interval',
			label: 'Update Meters Every (ms)',
			width: 6,
			default: DEFAULT_INTERVAL_MS,
			min: 100,
			max: 5000,
			step: 50,
		},
	]
}

/** The address a configuration points at, or '' when none is chosen. */
export function hostOf(config) {
	if (config.model === 'net1') return String(config.net1_host ?? '').trim()
	const found = String(config.bonjour_host ?? '').trim()
	// a found receiver is saved as "address:port"; the port is always the model's own
	if (found) return found.replace(/:\d+$/, '')
	return String(config.host ?? '').trim()
}
