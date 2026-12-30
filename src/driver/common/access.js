// Which receivers this module has asked for remote access. The note is made
// before asking, so access granted late, or during a close, is still given
// back; and it outlives a session, so access left behind by a dropout is too.
// Access this computer holds without such a note belongs to another program
// here: it is used, never given up.

const asked = new Set()

export const access = {
	asked: (family, host) => asked.has(`${family}:${host}`),
	note: (family, host, on) => (on ? asked.add(`${family}:${host}`) : asked.delete(`${family}:${host}`)),
}
