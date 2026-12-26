// The page's own files, sent fast: compressed once, and named by their content (?v=...), so a browser keeps them
// until the next release and never mixes old and new files. No build step: everything is worked out from public/.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const br = promisify(brotliCompress), gz = promisify(gzip);
type Ready = { body: Buffer; br?: Buffer; gzip?: Buffer };
type Release = { stamp: string; version: string; files: Map<string, Ready> };

export function createAssets(dir: string, names: Iterable<string>) {
  const list = [...names].sort(); let current: Promise<Release> | null = null, stamp = '';
  const link = (text: string, version: string) => text
    .replace(/(from\s+|import\()(['"])\.\/([\w-]+\.js)\2/g, (all, start, q, name) => list.includes(name) ? `${start}${q}./${name}?v=${version}${q}` : all)
    .replace(/(href|src)="\/([\w-]+\.(?:js|css|svg))"/g, (all, attr, name) => list.includes(name) ? `${attr}="/${name}?v=${version}"` : all);
  async function build(at: string): Promise<Release> {
    const raw = await Promise.all(list.map(async name => [name, await readFile(join(dir, name))] as const));
    const hash = createHash('sha256'); for (const [name, body] of raw) hash.update(name).update(body);
    const version = hash.digest('hex').slice(0, 12), files = new Map<string, Ready>();
    await Promise.all(raw.map(async ([name, bytes]) => {
      const kind = extname(name), text = kind === '.html' || kind === '.js' ? link(bytes.toString('utf8'), version) : bytes.toString('utf8');
      const body = Buffer.from(text);
      files.set(name, { body, br: await br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }), gzip: await gz(body) });
    }));
    return { stamp: at, version, files };
  }
  /** Built once; built again only when a file on disk changed (while developing). */
  async function release() {
    const now = (await Promise.all(list.map(async n => { const s = await stat(join(dir, n)); return `${s.mtimeMs}:${s.size}`; }))).join('|');
    if (!current || now !== stamp) { stamp = now; current = build(now); current.catch(() => { current = null; }); }
    return current;
  }
  return async (name: string, asked: string | null, accept: string) => {
    const { version, files } = await release(), f = files.get(name)!;
    const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    return { body: encoding ? f[encoding]! : f.body, encoding, keep: name !== 'index.html' && asked === version };
  };
}
