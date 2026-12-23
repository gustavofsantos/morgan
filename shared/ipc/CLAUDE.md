# morgan-ipc

One JSON value per line over a Unix socket. It carries any serializable type and knows no product.

- On connect both sides give a protocol version. An older daemon is told to retire and a new one is
  started; a newer daemon is an error.
- `make test MOD=morgan-ipc` uses real sockets in temporary folders.
