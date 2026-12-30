# companion-module-sennheiser-legacy-wireless

A [Bitfocus Companion](https://bitfocus.io/companion) module for Sennheiser EM 3731/3732/3732 COM, Digital 9000 EM 9046, and NET 1 with the EM 3532, EM 300/500/550 G2 and SR 300 IEM G2 receivers on its ports.

See [HELP.md](./companion/HELP.md) for how to use it, and [LICENSE](./LICENSE).

**Status:** this module has not been run against real receivers. Its receiver code has had early feedback from one EM 3732 user, in another program. The tests run against the simulators in `src/driver/fake`.

## Installing

1. Download `sennheiser-legacy-wireless-<version>.tgz` from the [latest release](https://github.com/mbsound/companion-module-sennheiser-legacy-wireless/releases/latest). Leave it packed.
2. In Companion, open **Modules** and import the file as a module package.
3. Under **Connections**, add a connection, search for "Sennheiser" and choose the EM 3731, EM 3732, EM 9046 or NET 1 entry.
4. Pick the receiver and enter its address, or turn on **Simulate** to try it without hardware.

Tried in Companion 5.0.5.

## Layout

|                                     |                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/main.js`                       | the module: configuration, status, and how often readings are passed on                              |
| `src/catalog.js`                    | what a model offers, from its settings table; actions, feedbacks, variables and presets come from it |
| `src/families.js`, `src/session.js` | each kind of receiver, and one receiver's session: reconnecting, and changes one at a time           |
| `src/ports/hub.js`                  | the fixed UDP ports, shared between the connections on one computer                                  |
| `src/driver`                        | the receivers' protocols, one folder per family, and a simulator for each                            |

## Developing

```sh
yarn install
yarn test
yarn package   # writes sennheiser-legacy-wireless-<version>.tgz, which Companion can import
```

Commands go one at a time, and the holder of remote access is checked before every change; only access this module took is given back.
