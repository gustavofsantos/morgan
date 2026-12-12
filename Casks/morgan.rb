# Homebrew cask for Morgan. This repository is its own tap:
#   brew tap gustavofsantos/morgan https://github.com/gustavofsantos/morgan
#   brew install --cask morgan
# It downloads the latest release's dmg, so it needs the releases to be downloadable.
cask "morgan" do
  version :latest
  sha256 :no_check

  url "https://github.com/gustavofsantos/morgan/releases/latest/download/Morgan_aarch64.dmg"
  name "Morgan"
  desc "Quadros e notas para você e seus agentes"
  homepage "https://github.com/gustavofsantos/morgan"

  depends_on arch: :arm64

  app "Morgan.app"
  # `morgan mcp` is what agents run; `morgan daemon` starts on its own.
  binary "#{appdir}/Morgan.app/Contents/MacOS/morgan"

  # The app is not notarized yet.
  postflight do
    system_command "/usr/bin/xattr", args: ["-dr", "com.apple.quarantine", "#{appdir}/Morgan.app"]
  end

  zap trash: "~/.morgan"
end
