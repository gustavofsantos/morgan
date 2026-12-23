# Morgan V4

Local apps for thinking and working with AI agents. This branch is a new monorepo in Rust with GPUI;
Morgan 0.3.x lives on `develop`. The first app is Morgan Issues, at its first step: a window.

## Try it (Linux and macOS)

Needs Rust stable. On Debian or Ubuntu, first:

```sh
sudo apt install libxkbcommon-dev libxkbcommon-x11-dev libwayland-dev libfontconfig-dev \
  libfreetype-dev libx11-xcb-dev libxcb1-dev libvulkan1
```

On macOS, install the Xcode command line tools (`xcode-select --install`). Then:

```sh
git switch v4-develop
make run
```

The first build takes a few minutes. Type accented text in the field to check your keyboard.
