-- Nothing to download: PostInstall clones the tag and builds it.
function PLUGIN:PreInstall(ctx)
  return { version = ctx.version }
end
