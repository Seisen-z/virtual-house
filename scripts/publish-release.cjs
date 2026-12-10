// Publishes the installer built by `npx tauri build` as a GitHub release, plus the latest.json the in-app updater reads.
// Usage: npm run publish-release   (after `npm run release -- X.Y.Z`, committing and pushing, and building with the signing key set)
// Needs GITHUB_TOKEN in .env (never printed). The Seisen Hub rules are inside the installer, which is why it is built on the owner's PC.
const fs = require('fs'), path = require('path');
const REPO = 'Seisen-z/virtual-house';
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const token = env.GITHUB_TOKEN; if (!token) throw new Error('GITHUB_TOKEN is missing from .env');
const version = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8')).version, tag = 'v' + version;
const dir = 'src-tauri/target/release/bundle/nsis';
const exe = fs.readdirSync(dir).find(f => f.endsWith('-setup.exe') && f.includes(version));
if (!exe) throw new Error(`No installer for ${version} in ${dir}. Run: npx tauri build`);
const sig = fs.readFileSync(path.join(dir, exe + '.sig'), 'utf8').trim();
const assetName = `Virtual-Office_${version}_x64-setup.exe`;
const api = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(opt.headers || {}) } });
  if (!r.ok) throw new Error(`${opt.method || 'GET'} ${url} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
};
(async () => {
  let rel = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${tag}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() : null);
  if (!rel) rel = await api(`https://api.github.com/repos/${REPO}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, target_commitish: 'main', name: `Virtual Office ${tag}`, body: 'Install Virtual Office with the setup file below. Existing installs update themselves.', draft: false, prerelease: false }) });
  for (const a of rel.assets || []) await api(a.url, { method: 'DELETE' });
  const upload = (name, data, type) => api(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', body: data, headers: { 'Content-Type': type } });
  const asset = await upload(assetName, fs.readFileSync(path.join(dir, exe)), 'application/octet-stream');
  const latest = { version, notes: `Virtual Office ${tag}`, pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature: sig, url: asset.browser_download_url } } };
  await upload('latest.json', JSON.stringify(latest, null, 2), 'application/json');
  console.log(`Released ${tag}: ${rel.html_url}`);
})().catch(e => { console.error(String(e.message || e).replace(token, '***')); process.exit(1); });
