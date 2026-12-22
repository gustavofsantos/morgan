-- mise plugin for Morgan. It builds Morgan from source, like the Homebrew formula:
--   mise use -g vfox:gustavofsantos/morgan
-- macOS gets Morgan.app (copied to /Applications, or ~/Applications) and `morgan`; Linux gets `morgan`.
-- The hooks are in hooks/; the build itself is tools/install-from-source.sh.
PLUGIN = {
  name = "morgan",
  version = "0.1.0",
  description = "Boards and notes for you and your agents",
  homepage = "https://github.com/gustavofsantos/morgan",
  notes = { "Compila do código: precisa de cargo, e no macOS de node e pnpm." },
}
