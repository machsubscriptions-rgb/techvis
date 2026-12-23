#!/bin/sh
# dist/app.js = vendor/techvis-vendor.js + src/ (bundled and minified by esbuild) + "})();"
#
# The libraries (three 0.187.0, @sparkjsdev/spark 2.4.0, mp4-muxer 5.2.2, GLTFLoader, TransformControls)
# are pre-bundled in vendor/techvis-vendor.js, so a build needs no network and no npm install:
# only an esbuild binary. src/ imports them by their usual names; shim/ maps those names onto the vendor file.
# To use a library export that shim/ does not list yet, see README.md ("Building without npm").
set -e
cd "$(dirname "$0")"
mkdir -p dist
if [ -n "$ESBUILD" ]; then ESB="$ESBUILD"
elif [ -x node_modules/.bin/esbuild ]; then ESB=node_modules/.bin/esbuild
elif [ -x /opt/npm-tools/node_modules/esbuild/bin/esbuild ]; then ESB=/opt/npm-tools/node_modules/esbuild/bin/esbuild
elif command -v esbuild >/dev/null 2>&1; then ESB=esbuild
else ESB="npx esbuild"; fi
$ESB src/main.js --bundle --format=iife --target=es2022 --outfile=dist/app.body.js --minify --legal-comments=none --log-level=warning \
  --alias:three=./shim/three.js \
  --alias:three/addons/controls/TransformControls.js=./shim/TransformControls.js \
  --alias:three/addons/loaders/GLTFLoader.js=./shim/GLTFLoader.js \
  --alias:@sparkjsdev/spark=./shim/spark.js \
  --alias:mp4-muxer=./shim/mp4-muxer.js
{ cat vendor/techvis-vendor.js; cat dist/app.body.js; printf '})();\n'; } > dist/app.js
rm dist/app.body.js
cp src/index.html src/style.css dist/
ls -la dist
