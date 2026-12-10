// Usage: npm run release -- 0.2.0
// Sets the version in package.json, tauri.conf.json and Cargo.toml, so the app, the installer and the update check agree.
// It does not commit, tag or push: review the change, then `git commit`, `git tag v0.2.0` and `git push --tags`.
const fs = require('fs');
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) { console.error('Give a version like 0.2.0'); process.exit(1); }
const edit = (f, fn) => fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8')));
edit('package.json', s => s.replace(/"version": "[^"]+"/, `"version": "${v}"`));
edit('src-tauri/tauri.conf.json', s => s.replace(/"version": "[^"]+"/, `"version": "${v}"`));
edit('src-tauri/Cargo.toml', s => s.replace(/^version = "[^"]+"/m, `version = "${v}"`));
console.log(`Version set to ${v}. Next: git commit, git tag v${v}, git push --tags`);
