// Copies the Seisen Hub rules into this app (so they are bundled) and rewrites the three Scripting Lab agent files with them.
// Usage: npm run sync:rules   (optionally: node scripts/sync-seisen-rules.cjs "D:\path\to\Seisen Hub")
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const src = process.argv[2] || 'D:/Seisen Hub';
const rulesDir = path.join(src, 'Rules'), dest = path.join(root, 'src', 'seisenRules');
if (!fs.existsSync(rulesDir)) { console.error('Rules folder not found: ' + rulesDir); process.exit(1); }
fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(dest)) if (f.endsWith('.md')) fs.unlinkSync(path.join(dest, f));
const files = fs.readdirSync(rulesDir).filter(f => f.endsWith('.md'));
for (const f of files) fs.copyFileSync(path.join(rulesDir, f), path.join(dest, f));
if (fs.existsSync(path.join(src, 'AGENTS.md'))) fs.copyFileSync(path.join(src, 'AGENTS.md'), path.join(dest, 'AGENTS.md'));
console.log('copied ' + files.length + ' rule files + AGENTS.md');

const map = require('../src/seisenMap.json'), defs = require('../src/agentDefs.json');
const prefix = f => f.split('_')[0];
const rulesFor = slug => map[slug].flatMap(p => p === '*' ? files : files.filter(f => prefix(f) === p)).sort((a, b) => files.indexOf(a) - files.indexOf(b))
  .map(f => fs.readFileSync(path.join(dest, f), 'utf8').trim()).join('\n\n');
for (const slug of Object.keys(map)) {
  const d = defs[slug];
  const text = `---\nname: ${slug}\ndescription: ${JSON.stringify(d.description)}\n---\n\n${d.prompt}\n\n# SEISEN HUB RULES (binding, verbatim from the project)\n\n${rulesFor(slug)}\n`;
  fs.writeFileSync(path.join(root, '.claude', 'agents', slug + '.md'), text);
  console.log(slug + ': ' + (map[slug].includes('*') ? files.length : map[slug].length) + ' rule files, ' + text.length + ' chars');
}
