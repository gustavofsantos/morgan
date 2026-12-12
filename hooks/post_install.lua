-- Clones the version's tag (or develop), builds it with tools/install-from-source.sh into the install
-- folder and, on macOS, copies Morgan.app to /Applications (~/Applications when that is not writable).
local cmd = require("cmd")

local function quote(s)
  return "'" .. s:gsub("'", "'\\''") .. "'"
end

function PLUGIN:PostInstall(ctx)
  local root = ctx.rootPath
  local _, info = next(ctx.sdkInfo)
  local version = info.version
  local ref = version == "develop" and "develop" or ("v" .. version)
  local src = root .. "/src"
  cmd.exec("rm -rf " .. quote(src))
  cmd.exec("git clone --quiet --depth 1 --branch " .. quote(ref)
    .. " https://github.com/gustavofsantos/morgan " .. quote(src))
  cmd.exec("sh tools/install-from-source.sh " .. quote(root), { cwd = src })
  cmd.exec("rm -rf " .. quote(src))
  if RUNTIME.osType == "darwin" then
    cmd.exec([[
      apps=/Applications; [ -w "$apps" ] || { apps="$HOME/Applications"; mkdir -p "$apps"; }
      rm -rf "$apps/Morgan.app" && cp -R ]] .. quote(root .. "/Morgan.app") .. [[ "$apps/"
    ]])
  end
end
