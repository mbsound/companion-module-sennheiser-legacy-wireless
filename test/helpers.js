// A stand-in for Companion: enough of its side of the module API to run the
// module, recording what the module hands over.

import Module from '../src/main.js'

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export async function until(test, ms = 8000, what = 'condition') {
	const end = Date.now() + ms
	for (;;) {
		const hit = await test()
		if (hit) return hit
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
		await wait(20)
	}
}

export function host(label = 'mics') {
	const h = {
		status: null,
		message: null,
		actions: {},
		feedbacks: {},
		presets: {},
		structure: [],
		definitions: {},
		values: {},
		updates: 0,
		checks: 0,
		checked: [],
		saved: null,
		statuses: [],
	}
	const context = {
		_isInstanceContext: true,
		id: 'test',
		label,
		upgradeScripts: [],
		saveConfig: (c) => (h.saved = structuredClone(c)),
		updateStatus: (s, m) => {
			h.statuses.push(s)
			Object.assign(h, { status: s, message: m })
		},
		setActionDefinitions: (a) => (h.actions = a),
		setFeedbackDefinitions: (f) => (h.feedbacks = f),
		setPresetDefinitions: (s, p) => Object.assign(h, { structure: s, presets: p }),
		setVariableDefinitions: (v) => {
			h.definitions = v
			// as Companion does: a variable that is still defined keeps its value
			h.values = Object.fromEntries(Object.entries(h.values).filter(([k]) => v[k]))
		},
		setVariableValues: (v) => {
			for (const k of Object.keys(v)) if (!h.definitions[k]) throw new Error(`variable ${k} has no definition`)
			h.updates += 1
			Object.assign(h.values, v)
		},
		checkFeedbacks: (...types) => {
			h.checks += 1
			h.checked = types.flat()
		},
		checkAllFeedbacks: () => (h.checks += 1),
		getVariableValue: (id) => h.values[id],
		sharedUdpSocketHandlers: new Map(),
	}
	const module = new Module(context)
	h.module = module
	h.act = (id, options = {}) => h.actions[id].callback({ options })
	h.test = (id, options = {}) => h.feedbacks[id].callback({ options })
	return h
}

export async function simulated(model, config = {}) {
	const h = host()
	await h.module.init({ model, simulate: true, interval: 100, ...config })
	await until(() => h.status === 'ok', 10_000, `${model} to connect`)
	h.fake = h.module.session.rig.fake
	return h
}
