# companion-module-sennheiser-legacy-wireless

A [Bitfocus Companion](https://bitfocus.io/companion) module for Sennheiser EM 3731/3732/3732 COM, Digital 9000 EM 9046, and NET 1 with the EM 3532, EM 300/500/550 G2 and SR 300 IEM G2 receivers on its ports.

See [HELP.md](./companion/HELP.md) for how to use it, and [LICENSE](./LICENSE).

**Status:** apart from early feedback on an EM 3732, nothing here has been verified on real receivers. The tests run against the simulators in `src/driver/fake`.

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
