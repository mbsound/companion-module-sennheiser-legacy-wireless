// What a model offers, from its settings table: the channels to choose from
// and each setting with a name and an id that fit Companion.

import { MODELS, TYPE_NAMES } from './families.js'

export const snake = (id) => id.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()

// Settings of different receiver types that show the same thing share a variable.
const VARIABLE_NAMES = {
	channelName: 'name',
	deviceName: 'device_name',
	g2Squelch: 'squelch',
	g2Display: 'display',
	srDisplay: 'display',
	em3532Channel: 'channel',
}
// Rows with an action of their own, or with nothing to follow.
const isUserChannel = (id) => /^userChannel\d+$/.test(id)
const SKIPPED = new Set(['identify', 'networkSettings'])

/** "EM 300/500/550 G2", from a list of type names; '' when every tunable type has the setting. */
export function typesLabel(names) {
	if (!names || names.length >= 5) return ''
	const g2 = names.map((n) => /^EM (300|500|550) G2$/.exec(n)?.[1]).filter(Boolean)
	const rest = names.filter((n) => !/^EM (300|500|550) G2$/.test(n))
	return [...(g2.length ? [`EM ${g2.join('/')} G2`] : []), ...rest].join(', ')
}

export const isToggle = (options) => options?.length === 2 && options[0] === 'Off' && options[1] === 'On'

/**
 * @param modelId  one of MODELS
 * @param unit     an open unit, or an outline of one
 * @param types    NET 1: { port: type } as far as known
 */
export function buildCatalog(modelId, unit, types = {}) {
	const model = MODELS[modelId]
	const { family } = model
	const typeName = (n) => TYPE_NAMES[types[n]] ?? null
	const channels = Array.from({ length: model.channels }, (_, i) => {
		const n = i + 1
		const name = family.id === 'net1' ? typeName(n) : null
		return { n, id: `${family.prefix}${n}`, label: `${family.word} ${n}${name ? ` (${name})` : ''}`, type: name }
	})
	const settings = family
		.settings(unit)
		.filter((s) => !SKIPPED.has(s.id) && !isUserChannel(s.id))
		.map((s) => {
			const suffix = typesLabel(s.visibleWhen?.in)
			return {
				...s,
				name: suffix ? `${s.label} (${suffix})` : s.label,
				actionId: snake(s.id),
				variableId: VARIABLE_NAMES[s.id] ?? snake(s.id),
				appliesTo: (ch) => !s.visibleWhen || !ch.type || s.visibleWhen.in.includes(ch.type),
				known: (ch) => !s.visibleWhen || (ch.type != null && s.visibleWhen.in.includes(ch.type)),
			}
		})
	return { model, family, channels, settings }
}
