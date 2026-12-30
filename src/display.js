// The picture of the Channel Status Display: RF bars for both antennas with
// the one in use lit, an AF bar, the battery and a mute sign. The background is
// clear, so the button's own color shows through.

// A button's drawing area below its top bar, drawn at twice its size for sharp edges.
const WIDTH = 72
const HEIGHT = 58
const SCALE = 2

const UNLIT = [58, 58, 58]
const DIM = [140, 140, 140]
const WHITE = [255, 255, 255]
const GREEN = [0, 210, 60]
const AMBER = [255, 176, 0]
const RED = [255, 40, 40]
const MUTE_RED = [204, 0, 0]
const BLACK = [0, 0, 0]

const GLYPHS = {
	A: ['010', '101', '111', '101', '101'],
	B: ['110', '101', '110', '101', '110'],
	E: ['111', '100', '110', '100', '111'],
	F: ['111', '100', '110', '100', '100'],
	M: ['101', '111', '111', '101', '101'],
	T: ['111', '010', '010', '010', '010'],
	U: ['101', '101', '101', '101', '111'],
}

const SEGMENTS = 10
const BAR = { top: 18, width: 7, segment: 3, pitch: 4 }
const COLUMNS = [44, 53, 62]

const share = (v, min, max) => (Number.isFinite(v) ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0)

/** How full each RF bar is, 0–1, on the meter scale of the receiver itself. */
export function rfShares(familyId, c) {
	const [values, min, max] = familyId === 'em9046' ? [c.rf, -103, -50] : [c.rfBar ?? c.rfPercent, 0, 100]
	return [0, 1].map((i) => share(values?.[i], min, max))
}

/** How full the AF bar is, 0–1. */
export function afShare(familyId, c) {
	if (familyId === 'em373x') return share(c.deviation, 0, 150)
	if (familyId === 'em9046') return share(c.af, -84, 0)
	return share(c.afPercent, 0, 100)
}

/** Lit segments: anything above nothing lights the first one. */
export const segments = (part) => (part > 0 ? Math.max(1, Math.round(part * SEGMENTS)) : 0)

class Picture {
	constructor() {
		this.data = Buffer.alloc(WIDTH * SCALE * HEIGHT * SCALE * 4)
	}

	rect(x, y, w, h, [r, g, b]) {
		for (let py = Math.round(y * SCALE); py < Math.round((y + h) * SCALE); py++)
			for (let px = Math.round(x * SCALE); px < Math.round((x + w) * SCALE); px++) {
				const at = (py * WIDTH * SCALE + px) * 4
				this.data[at] = r
				this.data[at + 1] = g
				this.data[at + 2] = b
				this.data[at + 3] = 255
			}
	}

	text(x, y, text, color) {
		for (const [i, ch] of [...text].entries())
			GLYPHS[ch].forEach((row, dy) => {
				for (const [dx, on] of [...row].entries()) if (on === '1') this.rect(x + i * 4 + dx, y + dy, 1, 1, color)
			})
	}

	bar(x, lit, colorOf) {
		for (let i = 0; i < SEGMENTS; i++)
			this.rect(x, BAR.top + (SEGMENTS - 1 - i) * BAR.pitch, BAR.width, BAR.segment, i < lit ? colorOf(i) : UNLIT)
	}
}

/**
 * @param familyId  which meter scales apply
 * @param c         the channel's readings, or null while nothing is connected
 * @param icons     what to draw: rf, audio, battery, mute
 */
export function drawStatus(familyId, c, icons) {
	const picture = new Picture()
	const show = new Set(icons)
	const readings = c ?? {}
	// a transmitter on a port (SR 300 IEM G2) has neither RF nor a battery to report
	if (readings.transmitter === true) for (const icon of ['rf', 'battery']) show.delete(icon)

	if (show.has('rf')) {
		const columns = show.has('audio') ? COLUMNS.slice(0, 2) : COLUMNS.slice(1).map((x, i) => (i ? x : x + 1))
		rfShares(familyId, readings).forEach((part, i) => {
			const name = 'AB'[i]
			const x = columns[i]
			// only some receivers say which antenna they are using
			const inUse = readings.antenna === name
			if (inUse) picture.rect(x, 10, BAR.width, 7, GREEN)
			picture.text(x + 2, 11, name, inUse ? BLACK : DIM)
			picture.bar(x, segments(part), () => GREEN)
		})
	}
	if (show.has('audio')) {
		const peak = Boolean(readings.afPeakHeld ?? readings.afPeak)
		const lit = peak ? SEGMENTS : Math.min(SEGMENTS - 1, segments(afShare(familyId, readings)))
		picture.text(COLUMNS[2], 11, 'AF', peak ? RED : DIM)
		picture.bar(COLUMNS[2], lit, (i) => (i === SEGMENTS - 1 ? RED : i >= SEGMENTS - 3 ? AMBER : GREEN))
	}
	if (show.has('battery')) {
		const percent = readings.batteryPercent
		const known = percent != null
		const color = readings.batteryLow ? RED : known ? WHITE : UNLIT
		picture.rect(2, 49, 18, 8, color)
		picture.rect(20, 51, 2, 4, color)
		picture.rect(3, 50, 16, 6, BLACK)
		if (known) picture.rect(4, 51, Math.round((14 * Math.min(100, Math.max(0, percent))) / 100), 4, color)
		// an empty battery still shows a sliver, unlike one that is not reported
		if (known && percent <= 0) picture.rect(4, 51, 1, 4, color)
	}
	if (show.has('mute') && readings.mute) {
		picture.rect(24, 49, 19, 8, MUTE_RED)
		picture.text(26, 50.5, 'MUTE', WHITE)
	}
	return {
		imageBuffer: picture.data.toString('base64'),
		imageBufferEncoding: { pixelFormat: 'RGBA' },
		imageBufferPosition: {
			x: 0,
			y: 0,
			width: WIDTH * SCALE,
			height: HEIGHT * SCALE,
			drawScale: 1 / SCALE,
		},
	}
}
