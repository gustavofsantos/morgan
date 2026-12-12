local cmd = require("cmd")

-- Versions are the repository's v* tags, newest first; `develop` builds the newest commit.
local function newer(a, b)
  local x, y = {}, {}
  for n in a:gmatch("%d+") do x[#x + 1] = tonumber(n) end
  for n in b:gmatch("%d+") do y[#y + 1] = tonumber(n) end
  for i = 1, math.max(#x, #y) do
    if (x[i] or 0) ~= (y[i] or 0) then return (x[i] or 0) > (y[i] or 0) end
  end
  return false
end

function PLUGIN:Available(ctx)
  local out = cmd.exec("git ls-remote --tags --refs https://github.com/gustavofsantos/morgan 'v*'")
  local versions = {}
  for version in out:gmatch("refs/tags/v(%d+%.%d+%.%d+)") do
    versions[#versions + 1] = version
  end
  table.sort(versions, newer)
  local result = {}
  for _, version in ipairs(versions) do
    result[#result + 1] = { version = version }
  end
  result[#result + 1] = { version = "develop", rolling = true }
  return result
end
