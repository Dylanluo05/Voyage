import { readFileSync } from 'fs';
import { parseSocialLink, readPost } from '../lib/socialLinks';

// Trial: how many real post links give us a caption? Run it where the API runs, because the platforms
// may treat a server's address differently from a laptop's:
//   node dist/scripts/trialPostLinks.js links.txt      (one link per line; "-" reads from stdin)
// Reads public pages only. Uses no AI and no database.
async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: trialPostLinks <file with one link per line, or ->');
  const lines = readFileSync(file === '-' ? 0 : file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const tally: Record<string, { total: number; read: number }> = {};
  for (const line of lines) {
    const link = parseSocialLink(line);
    if (!link) {
      console.log(`SKIP  not a supported post link: ${line}`);
      continue;
    }
    const { source, caption } = await readPost(link);
    const t = (tally[source.platform] ??= { total: 0, read: 0 });
    t.total += 1;
    if (caption) t.read += 1;
    console.log(`${caption ? 'READ ' : 'FAIL '} ${source.url}\n      ${caption ? caption.replace(/\s+/g, ' ').slice(0, 160) : 'no caption'}`);
    await new Promise((r) => setTimeout(r, 1500)); // be polite
  }
  console.log('\nCaptions read:');
  for (const [platform, t] of Object.entries(tally)) console.log(`  ${platform}: ${t.read} of ${t.total}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
