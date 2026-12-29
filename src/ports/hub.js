// The fixed UDP ports, shared between every connection on this computer.
//
// EM 373x receivers and NET 1 units send to fixed port numbers, and Companion
// runs each connection in a process of its own. A datagram sent to one
// computer reaches only one of several sockets on the same port, so the
// connections share one set: the first to start holds the ports (the "hub")
// and hands every datagram to the others over a loopback TCP link; the others
// send through it. When the hub's connection stops, another takes over.
//
// Companion's own shared sockets are not used: they cannot join a multicast
// group, and they refuse a port another program has open.

import dgram from 'node:dgram'
import net from 'node:net'
import { EventEmitter } from 'node:events'

export const HUB_PORT = 38137
const HELLO = 'companion-sennheiser-legacy/1'
const HELLO_MS = 1500
const MAX_FRAME = 256 * 1024

// --- frames: u32 length, u16 header length, JSON header, payload ------------

export function encodeFrame(header, payload = Buffer.alloc(0)) {
	const h = Buffer.from(JSON.stringify(header), 'utf8')
	const out = Buffer.alloc(6 + h.length + payload.length)
	out.writeUInt32BE(2 + h.length + payload.length, 0)
	out.writeUInt16BE(h.length, 4)
	h.copy(out, 6)
	payload.copy(out, 6 + h.length)
	return out
}

export class FrameSplitter {
	buf = Buffer.alloc(0)

	/** Feed bytes; returns the whole frames in them. Throws on something that is not a frame. */
	push(chunk) {
		this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
		const out = []
		while (this.buf.length >= 6) {
			const len = this.buf.readUInt32BE(0)
			const hlen = this.buf.readUInt16BE(4)
			if (len > MAX_FRAME || len < 2 + hlen) throw new Error('not a hub frame')
			if (this.buf.length < 4 + len) break
			const header = JSON.parse(this.buf.toString('utf8', 6, 6 + hlen))
			out.push({ header, payload: Buffer.from(this.buf.subarray(6 + hlen, 4 + len)) })
			this.buf = this.buf.subarray(4 + len)
		}
		return out
	}
}

// --- the hub: owns the real sockets -----------------------------------------

/** Whether another program on this computer already has `port` open. */
function inUseElsewhere(port) {
	return new Promise((resolve) => {
		const s = dgram.createSocket({ type: 'udp4' })
		s.once('error', (err) => {
			s.close()
			resolve(err.code === 'EADDRINUSE')
		})
		s.bind({ port, exclusive: true }, () => s.close(() => resolve(false)))
	})
}

class Hub {
	constructor() {
		this.ports = new Map() // port -> { socket, ready, clients: Set, groups: Set }
		this.slots = new Map() // client -> number
	}

	/** A small number of its own for each client, `wanted` if it is free. */
	addClient(client, wanted) {
		const taken = new Set(this.slots.values())
		let slot = Number.isInteger(wanted) && wanted >= 0 && !taken.has(wanted) ? wanted : 0
		while (taken.has(slot)) slot += 1
		this.slots.set(client, slot)
		return slot
	}

	removeClient(client) {
		this.slots.delete(client)
		for (const port of [...this.ports.keys()]) this.close(client, port)
	}

	async open(client, port) {
		let p = this.ports.get(port)
		if (!p) {
			p = { socket: null, clients: new Set(), groups: new Set(), shared: false }
			p.ready = this.bind(port, p)
			this.ports.set(port, p)
			p.ready.catch(() => {
				if (this.ports.get(port) === p) this.ports.delete(port)
			})
		}
		p.clients.add(client)
		await p.ready
		return { shared: p.shared }
	}

	async bind(port, p) {
		p.shared = await inUseElsewhere(port)
		await new Promise((resolve, reject) => {
			const s = dgram.createSocket({ type: 'udp4', reuseAddr: true })
			s.once('error', (err) => {
				s.close()
				reject(err)
			})
			s.on('message', (msg, rinfo) => {
				for (const c of p.clients) c.receive(port, msg, rinfo)
			})
			s.bind(port, () => {
				s.removeAllListeners('error')
				s.on('error', () => {}) // not fatal once bound: sessions time out and retry
				p.socket = s
				resolve()
			})
		})
		// everyone left while it was binding
		if (!p.clients.size) this.shut(port, p)
	}

	shut(port, p) {
		if (this.ports.get(port) === p) this.ports.delete(port)
		p.socket?.close()
		p.socket = null
	}

	close(client, port) {
		const p = this.ports.get(port)
		if (!p?.clients.delete(client)) return
		if (!p.clients.size && p.socket) this.shut(port, p)
	}

	join(port, group, iface) {
		const p = this.ports.get(port)
		if (!p?.socket) return
		try {
			p.socket.addMembership(group, iface)
			p.socket.setMulticastLoopback(false)
		} catch {
			// joined already, or an interface without multicast
		}
	}

	send(port, buf, toPort, to, iface, done) {
		const s = this.ports.get(port)?.socket
		if (!s) return done(Object.assign(new Error('the port is not open'), { code: 'ENOTOPEN' }))
		try {
			if (iface) s.setMulticastInterface(iface)
			s.send(buf, toPort, to, (err) => done(err ?? null))
		} catch (err) {
			done(err)
		}
	}

	stop() {
		for (const [port, p] of [...this.ports]) this.shut(port, p)
		this.slots.clear()
	}
}

/** The hub's side of one remote connection. */
class RemoteClient {
	constructor(hub, socket) {
		const splitter = new FrameSplitter()
		let greeted = false
		const tell = (header, payload) => {
			if (!socket.destroyed) socket.write(encodeFrame(header, payload))
		}
		this.receive = (port, msg, rinfo) => tell({ t: 'msg', port, from: rinfo.address, fromPort: rinfo.port }, msg)
		const handle = ({ header: h, payload }) => {
			if (!greeted) {
				if (h.t !== 'hello' || h.hello !== HELLO) throw new Error('not one of ours')
				greeted = true
				tell({ t: 'hello', hello: HELLO, slot: hub.addClient(this, h.slot) })
				return
			}
			if (h.t === 'open') {
				hub.open(this, h.port).then(
					(r) => tell({ t: 'opened', port: h.port, ...r }),
					(err) => tell({ t: 'failed', port: h.port, code: err.code, message: err.message }),
				)
			} else if (h.t === 'close') hub.close(this, h.port)
			else if (h.t === 'join') hub.join(h.port, h.group, h.iface)
			else if (h.t === 'send')
				hub.send(h.port, payload, h.toPort, h.to, h.iface, (err) =>
					tell({ t: 'sent', id: h.id, ...(err ? { code: err.code, message: err.message } : {}) }),
				)
		}
		socket.setNoDelay(true)
		socket.on('data', (chunk) => {
			try {
				for (const f of splitter.push(chunk)) handle(f)
			} catch {
				socket.destroy()
			}
		})
		socket.on('error', () => {})
		socket.on('close', () => hub.removeClient(this))
	}
}

// --- what a connection uses --------------------------------------------------

/**
 * This connection's way to the shared ports: the hub itself when it is the
 * first here, else a link to it. `createSocket()` gives the part of a
 * dgram socket the drivers use. Emits 'role' ('hub' | 'client' | 'alone').
 */
export class SharedPorts extends EventEmitter {
	constructor({ hubPort = HUB_PORT } = {}) {
		super()
		this.hubPort = hubPort
		this.role = null
		this.slot = null
		this.hub = null
		this.server = null
		this.link = null
		this.sockets = new Set()
		this.sends = new Map()
		this.sendId = 0
		this.stopped = false
		this.starting = null
	}

	start() {
		this.starting ??= this.join()
		return this.starting
	}

	async join() {
		// each round: be the hub, or reach the one that is
		for (let i = 0; i < 5 && !this.stopped; i++) {
			if (await this.becomeHub()) return
			if (await this.becomeClient()) return
			await new Promise((r) => setTimeout(r, 50 + Math.random() * 200))
		}
		if (this.stopped) return
		// something else holds the hub's port: open the UDP ports without sharing them
		this.hub = new Hub()
		this.slot = this.hub.addClient(this.local(), this.slot)
		this.setRole('alone')
	}

	/** This process as a client of its own hub. */
	local() {
		this.self ??= { receive: (port, msg, rinfo) => this.deliver(port, msg, rinfo) }
		return this.self
	}

	setRole(role) {
		this.role = role
		this.emit('role', role)
		// sockets opened before a change of hub are opened again on the new one
		for (const s of this.sockets) if (s.bound) this.openOn(s).catch(() => {})
	}

	becomeHub() {
		return new Promise((resolve) => {
			const server = net.createServer()
			server.once('error', () => resolve(false))
			server.listen({ port: this.hubPort, host: '127.0.0.1', exclusive: true }, () => {
				server.removeAllListeners('error')
				server.on('error', () => {})
				if (this.stopped) {
					server.close()
					return resolve(true)
				}
				this.hub = new Hub()
				this.server = server
				this.remotes = new Set()
				server.on('connection', (socket) => {
					this.remotes.add(socket)
					socket.on('close', () => this.remotes?.delete(socket))
					new RemoteClient(this.hub, socket)
				})
				this.slot = this.hub.addClient(this.local(), this.slot)
				this.setRole('hub')
				resolve(true)
			})
		})
	}

	becomeClient() {
		return new Promise((resolve) => {
			const socket = net.connect({ port: this.hubPort, host: '127.0.0.1' })
			const splitter = new FrameSplitter()
			let greeted = false
			const timer = setTimeout(() => socket.destroy(), HELLO_MS)
			socket.setNoDelay(true)
			socket.on('error', () => {})
			socket.on('connect', () => socket.write(encodeFrame({ t: 'hello', hello: HELLO, slot: this.slot })))
			socket.on('data', (chunk) => {
				try {
					for (const { header: h, payload } of splitter.push(chunk)) {
						if (!greeted) {
							if (h.t !== 'hello' || h.hello !== HELLO || this.stopped) throw new Error('not a hub')
							greeted = true
							clearTimeout(timer)
							this.link = socket
							this.slot = h.slot
							this.setRole('client')
							resolve(true)
						} else if (h.t === 'msg') this.deliver(h.port, payload, { address: h.from, port: h.fromPort })
						else if (h.t === 'opened' || h.t === 'failed') this.emit(`port:${h.port}`, h)
						else if (h.t === 'sent') {
							const done = this.sends.get(h.id)
							this.sends.delete(h.id)
							done?.(h.message ? Object.assign(new Error(h.message), { code: h.code }) : null)
						}
					}
				} catch {
					socket.destroy()
				}
			})
			socket.on('close', () => {
				clearTimeout(timer)
				if (!greeted) return resolve(false)
				// the hub has gone: whoever is quickest takes over
				this.link = null
				for (const done of this.sends.values())
					done(Object.assign(new Error('the shared port is changing hands'), { code: 'EAGAIN' }))
				this.sends.clear()
				if (this.stopped) return
				this.starting = this.join()
			})
		})
	}

	deliver(port, msg, rinfo) {
		for (const s of this.sockets) if (s.bound && s.port === port) s.emit('message', msg, rinfo)
	}

	/** Open `s.port` on the current hub and join its groups; resolves { shared }. */
	async openOn(s) {
		let result
		if (this.hub) result = await this.hub.open(this.local(), s.port)
		else if (this.link) {
			result = await new Promise((resolve, reject) => {
				const on = (h) => {
					clearTimeout(timer)
					if (h.t === 'opened') resolve(h)
					else reject(Object.assign(new Error(h.message), { code: h.code }))
				}
				const timer = setTimeout(() => {
					this.off(`port:${s.port}`, on)
					reject(Object.assign(new Error('the connection holding the port did not answer'), { code: 'ETIMEDOUT' }))
				}, 3000)
				this.once(`port:${s.port}`, on)
				this.link.write(encodeFrame({ t: 'open', port: s.port }))
			})
		} else throw Object.assign(new Error('the shared port is changing hands'), { code: 'EAGAIN' })
		for (const [group, iface] of s.groups) this.joinGroup(s.port, group, iface)
		return result
	}

	joinGroup(port, group, iface) {
		if (this.hub) this.hub.join(port, group, iface)
		else this.link?.write(encodeFrame({ t: 'join', port, group, iface }))
	}

	sendFrom(port, buf, toPort, to, iface, done) {
		if (this.hub) this.hub.send(port, buf, toPort, to, iface, done)
		else if (this.link) {
			const id = ++this.sendId
			this.sends.set(id, done)
			this.link.write(encodeFrame({ t: 'send', id, port, to, toPort, iface }, buf))
		} else done(Object.assign(new Error('the shared port is changing hands'), { code: 'EAGAIN' }))
	}

	drop(s) {
		this.sockets.delete(s)
		if (!s.bound || [...this.sockets].some((x) => x.bound && x.port === s.port)) return
		if (this.hub) this.hub.close(this.local(), s.port)
		else this.link?.write(encodeFrame({ t: 'close', port: s.port }))
	}

	createSocket = () => {
		const s = new PortSocket(this)
		this.sockets.add(s)
		return s
	}

	async stop() {
		this.stopped = true
		await this.starting?.catch(() => {})
		this.sockets.clear()
		this.hub?.stop()
		this.link?.destroy()
		if (this.server) {
			for (const r of this.remotes) r.destroy()
			await new Promise((r) => this.server.close(r))
		}
		this.hub = this.link = this.server = null
	}
}

/** The dgram.Socket calls the drivers make, on a shared port. */
class PortSocket extends EventEmitter {
	constructor(ports) {
		super()
		this.ports = ports
		this.port = null
		this.bound = false
		this.groups = []
		this.iface = null
		this.sharedWithOther = false
	}

	bind(port, cb) {
		this.port = port
		this.ports
			.start()
			.then(() => this.ports.openOn(this))
			.then(
				({ shared }) => {
					this.sharedWithOther = Boolean(shared)
					this.bound = true
					cb?.()
				},
				(err) => this.emit('error', err),
			)
	}

	address() {
		return { address: '0.0.0.0', family: 'IPv4', port: this.port }
	}

	addMembership(group, iface) {
		this.groups.push([group, iface])
		this.ports.joinGroup(this.port, group, iface)
	}

	setMulticastInterface(iface) {
		this.iface = iface
	}

	setMulticastLoopback() {}

	send(buf, port, address, cb) {
		const multicast = Number(address.split('.')[0]) >= 224
		this.ports.sendFrom(this.port, buf, port, address, multicast ? this.iface : null, (err) => cb?.(err))
	}

	close() {
		this.ports.drop(this)
		this.bound = false
	}
}
